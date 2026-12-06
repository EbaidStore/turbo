#include "shift/agent_http.h"
#include "shift/agent_types.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int append(char *out, size_t cap, size_t *used, const char *fmt, ...) {
    va_list args;
    int n;
    if (*used >= cap) return AGENT_ERR_OVERFLOW;
    va_start(args, fmt);
    n = vsnprintf(out + *used, cap - *used, fmt, args);
    va_end(args);
    if (n < 0 || (size_t)n >= cap - *used) return AGENT_ERR_OVERFLOW;
    *used += (size_t)n;
    return AGENT_OK;
}

int agent_http_build_request(char *out, size_t cap,
                             const char *method, const char *path,
                             const char *host, const char *content_type,
                             const char *body,
                             const agent_http_header *headers, size_t header_count) {
    size_t used = 0;
    size_t body_len = body ? strlen(body) : 0;
    size_t i;

    if (!out || cap == 0 || !method || !path || !host) return AGENT_ERR_INVALID;

    if (append(out, cap, &used, "%s %s HTTP/1.1\r\n", method, path) != AGENT_OK ||
        append(out, cap, &used, "Host: %s\r\n", host) != AGENT_OK) {
        return AGENT_ERR_OVERFLOW;
    }
    if (content_type && content_type[0]) {
        if (append(out, cap, &used, "Content-Type: %s\r\n", content_type) != AGENT_OK) {
            return AGENT_ERR_OVERFLOW;
        }
    }
    if (append(out, cap, &used, "Content-Length: %zu\r\n", body_len) != AGENT_OK ||
        append(out, cap, &used, "Connection: close\r\n") != AGENT_OK) {
        return AGENT_ERR_OVERFLOW;
    }
    for (i = 0; i < header_count; i++) {
        if (headers[i].name && headers[i].value) {
            if (append(out, cap, &used, "%s: %s\r\n", headers[i].name, headers[i].value) != AGENT_OK) {
                return AGENT_ERR_OVERFLOW;
            }
        }
    }
    if (append(out, cap, &used, "\r\n") != AGENT_OK) return AGENT_ERR_OVERFLOW;
    if (body_len > 0) {
        if (used + body_len >= cap) return AGENT_ERR_OVERFLOW;
        memcpy(out + used, body, body_len);
        used += body_len;
        out[used] = '\0';
    }
    return AGENT_OK;
}

static int ci_equal_n(const char *a, const char *b, size_t n) {
    size_t i;
    for (i = 0; i < n; i++) {
        char x = a[i];
        char y = b[i];
        if (x >= 'A' && x <= 'Z') x = (char)(x - 'A' + 'a');
        if (y >= 'A' && y <= 'Z') y = (char)(y - 'A' + 'a');
        if (x != y) return 0;
    }
    return 1;
}

static int ci_contains(const char *haystack, size_t hay_len, const char *needle) {
    size_t nlen = strlen(needle);
    size_t i;
    if (nlen == 0 || hay_len < nlen) return 0;
    for (i = 0; i + nlen <= hay_len; i++) {
        if (ci_equal_n(haystack + i, needle, nlen)) return 1;
    }
    return 0;
}

/*
 * Finds "Name: value" inside a header block that uses CRLF line endings.
 * The value is copied without surrounding whitespace.
 */
static int header_find(const char *headers, size_t len, const char *name,
                       char *out, size_t cap) {
    size_t pos = 0;
    size_t name_len = strlen(name);

    while (pos < len) {
        size_t line_end = pos;
        size_t colon;
        size_t value_start;
        size_t value_end;

        while (line_end + 1 < len && !(headers[line_end] == '\r' && headers[line_end + 1] == '\n')) {
            line_end++;
        }
        if (line_end + 1 >= len) line_end = len;

        colon = pos;
        while (colon < line_end && headers[colon] != ':') colon++;
        if (colon < line_end && colon - pos == name_len &&
            ci_equal_n(headers + pos, name, name_len)) {
            value_start = colon + 1;
            while (value_start < line_end &&
                   (headers[value_start] == ' ' || headers[value_start] == '\t')) {
                value_start++;
            }
            value_end = line_end;
            while (value_end > value_start &&
                   (headers[value_end - 1] == ' ' || headers[value_end - 1] == '\t' ||
                    headers[value_end - 1] == '\r')) {
                value_end--;
            }
            if (value_end - value_start + 1 > cap) return AGENT_ERR_OVERFLOW;
            memcpy(out, headers + value_start, value_end - value_start);
            out[value_end - value_start] = '\0';
            return AGENT_OK;
        }

        pos = (line_end + 2 <= len) ? line_end + 2 : len;
    }
    return AGENT_ERR_INVALID;
}

static int parse_decimal(const char *text, size_t *out) {
    size_t value = 0;
    size_t i;
    if (!text || text[0] == '\0') return AGENT_ERR_INVALID;
    for (i = 0; text[i]; i++) {
        if (text[i] < '0' || text[i] > '9') return AGENT_ERR_INVALID;
        if (value > (SIZE_MAX - 9) / 10) return AGENT_ERR_OVERFLOW;
        value = value * 10 + (size_t)(text[i] - '0');
    }
    *out = value;
    return AGENT_OK;
}

int agent_http_parse_response(const char *raw, size_t len, agent_http_response *out) {
    const char *sep;
    const char *headers_start;
    size_t headers_len;
    size_t status;
    size_t body_offset;
    char value[128];

    if (!raw || !out) return AGENT_ERR_INVALID;
    memset(out, 0, sizeof(*out));

    sep = NULL;
    for (status = 0; status + 3 < len; status++) {
        if (raw[status] == '\r' && raw[status + 1] == '\n' &&
            raw[status + 2] == '\r' && raw[status + 3] == '\n') {
            sep = raw + status;
            break;
        }
    }
    if (!sep) return AGENT_ERR_INVALID;
    body_offset = (size_t)(sep - raw) + 4;

    if (len < 12 || memcmp(raw, "HTTP/1.", 7) != 0) return AGENT_ERR_INVALID;
    {
        const char *space = memchr(raw, ' ', 12);
        if (!space) return AGENT_ERR_INVALID;
        if (space + 4 > sep) return AGENT_ERR_INVALID;
        if (space[1] < '0' || space[1] > '9' ||
            space[2] < '0' || space[2] > '9' ||
            space[3] < '0' || space[3] > '9') {
            return AGENT_ERR_INVALID;
        }
        out->status = (space[1] - '0') * 100 + (space[2] - '0') * 10 + (space[3] - '0');
    }

    headers_start = memchr(raw, '\n', len);
    if (!headers_start) return AGENT_ERR_INVALID;
    headers_start++;
    if (headers_start > sep) {
        headers_len = 0;
        headers_start = sep;
    } else {
        headers_len = (size_t)(sep - headers_start);
    }

    out->headers = headers_start;
    out->headers_len = headers_len;
    out->body = raw + body_offset;
    out->body_len = len - body_offset;

    if (header_find(headers_start, headers_len, "Transfer-Encoding", value, sizeof(value)) == AGENT_OK &&
        ci_contains(value, strlen(value), "chunked")) {
        return AGENT_ERR_UNSUPPORTED;
    }

    if (header_find(headers_start, headers_len, "Content-Length", value, sizeof(value)) == AGENT_OK) {
        size_t declared;
        if (parse_decimal(value, &declared) != AGENT_OK) return AGENT_ERR_INVALID;
        if (declared > out->body_len) return AGENT_ERR_INVALID; /* truncated */
        out->body_len = declared;
    }

    return AGENT_OK;
}

int agent_http_header_get(const agent_http_response *resp, const char *name,
                          char *out, size_t cap) {
    if (!resp || !name || !out || cap == 0) return AGENT_ERR_INVALID;
    return header_find(resp->headers, resp->headers_len, name, out, cap);
}
