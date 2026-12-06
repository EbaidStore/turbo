#ifndef SHIFT_AGENT_HTTP_H
#define SHIFT_AGENT_HTTP_H

#include "shift/agent_types.h"

#include <stddef.h>
#include <stdint.h>

typedef struct {
    const char *name;
    const char *value;
} agent_http_header;

typedef struct {
    int status;
    const char *headers;
    size_t headers_len;
    const char *body;
    size_t body_len;
} agent_http_response;

/*
 * Builds a complete HTTP/1.1 request with Content-Length and
 * "Connection: close". Returns AGENT_OK or AGENT_ERR_OVERFLOW.
 */
int agent_http_build_request(char *out, size_t cap,
                             const char *method, const char *path,
                             const char *host, const char *content_type,
                             const char *body,
                             const agent_http_header *headers, size_t header_count);

/*
 * Parses a raw response. Only Content-Length or close-delimited bodies are
 * accepted; Transfer-Encoding: chunked is rejected because the bridge never
 * uses it. The pointers reference the caller's buffer.
 */
int agent_http_parse_response(const char *raw, size_t len, agent_http_response *out);

/* Case-insensitive header lookup. Returns AGENT_OK or AGENT_ERR_INVALID. */
int agent_http_header_get(const agent_http_response *resp, const char *name,
                          char *out, size_t cap);

#endif /* SHIFT_AGENT_HTTP_H */
