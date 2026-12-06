#include "shift/agent_json.h"
#include "shift/agent_types.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    json_doc *doc;
    const char *start;
    const char *p;
    const char *end;
    int depth;
} json_parser;

static void set_error(json_parser *p, const char *message) {
    if (p->doc->error == NULL) {
        p->doc->error = message;
        p->doc->error_pos = (size_t)(p->p - p->start);
    }
}

static json_value *alloc_node(json_parser *p) {
    json_value *v;
    if (p->doc->node_count >= AGENT_JSON_MAX_NODES) {
        set_error(p, "json: node pool exhausted");
        return NULL;
    }
    v = &p->doc->nodes[p->doc->node_count++];
    memset(v, 0, sizeof(*v));
    return v;
}

static json_member *alloc_member(json_parser *p) {
    json_member *m;
    if (p->doc->member_count >= AGENT_JSON_MAX_MEMBERS) {
        set_error(p, "json: member pool exhausted");
        return NULL;
    }
    m = &p->doc->members[p->doc->member_count++];
    memset(m, 0, sizeof(*m));
    return m;
}

static void skip_ws(json_parser *p) {
    while (p->p < p->end) {
        char c = *p->p;
        if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
            p->p++;
        } else {
            break;
        }
    }
}

static int string_put_byte(json_parser *p, char c) {
    if (p->doc->string_used + 1 >= AGENT_JSON_MAX_STRING) {
        set_error(p, "json: string pool exhausted");
        return AGENT_ERR_NOMEM;
    }
    p->doc->strings[p->doc->string_used++] = c;
    return AGENT_OK;
}

static int string_put_utf8(json_parser *p, uint32_t cp) {
    if (cp <= 0x7f) {
        return string_put_byte(p, (char)cp);
    } else if (cp <= 0x7ff) {
        if (string_put_byte(p, (char)(0xc0 | (cp >> 6))) != AGENT_OK) return AGENT_ERR_NOMEM;
        return string_put_byte(p, (char)(0x80 | (cp & 0x3f)));
    } else if (cp <= 0xffff) {
        if (string_put_byte(p, (char)(0xe0 | (cp >> 12))) != AGENT_OK) return AGENT_ERR_NOMEM;
        if (string_put_byte(p, (char)(0x80 | ((cp >> 6) & 0x3f))) != AGENT_OK) return AGENT_ERR_NOMEM;
        return string_put_byte(p, (char)(0x80 | (cp & 0x3f)));
    } else if (cp <= 0x10ffff) {
        if (string_put_byte(p, (char)(0xf0 | (cp >> 18))) != AGENT_OK) return AGENT_ERR_NOMEM;
        if (string_put_byte(p, (char)(0x80 | ((cp >> 12) & 0x3f))) != AGENT_OK) return AGENT_ERR_NOMEM;
        if (string_put_byte(p, (char)(0x80 | ((cp >> 6) & 0x3f))) != AGENT_OK) return AGENT_ERR_NOMEM;
        return string_put_byte(p, (char)(0x80 | (cp & 0x3f)));
    }
    set_error(p, "json: invalid code point");
    return AGENT_ERR_INVALID;
}

static int hex4(const char *p, uint32_t *out) {
    uint32_t v = 0;
    int i;
    for (i = 0; i < 4; i++) {
        char c = p[i];
        v <<= 4;
        if (c >= '0' && c <= '9') v |= (uint32_t)(c - '0');
        else if (c >= 'a' && c <= 'f') v |= (uint32_t)(c - 'a' + 10);
        else if (c >= 'A' && c <= 'F') v |= (uint32_t)(c - 'A' + 10);
        else return 0;
    }
    *out = v;
    return 1;
}

/* Parses a string literal, returning a pointer into the doc string pool. */
static int parse_string(json_parser *p, const char **out, size_t *out_len) {
    size_t start = p->doc->string_used;
    int closed = 0;

    if (p->p >= p->end || *p->p != '"') {
        set_error(p, "json: expected string");
        return AGENT_ERR_INVALID;
    }
    p->p++;

    while (p->p < p->end) {
        unsigned char c = (unsigned char)*p->p++;
        if (c == '"') {
            closed = 1;
            break;
        }
        if (c < 0x20) {
            set_error(p, "json: control character in string");
            return AGENT_ERR_INVALID;
        }
        if (c == '\\') {
            char esc;
            if (p->p >= p->end) {
                set_error(p, "json: truncated escape");
                return AGENT_ERR_INVALID;
            }
            esc = *p->p++;
            switch (esc) {
                case '"': if (string_put_byte(p, '"') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case '\\': if (string_put_byte(p, '\\') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case '/': if (string_put_byte(p, '/') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case 'b': if (string_put_byte(p, '\b') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case 'f': if (string_put_byte(p, '\f') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case 'n': if (string_put_byte(p, '\n') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case 'r': if (string_put_byte(p, '\r') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case 't': if (string_put_byte(p, '\t') != AGENT_OK) return AGENT_ERR_NOMEM; break;
                case 'u': {
                    uint32_t cp;
                    if (p->end - p->p < 4 || !hex4(p->p, &cp)) {
                        set_error(p, "json: bad unicode escape");
                        return AGENT_ERR_INVALID;
                    }
                    p->p += 4;
                    if (cp >= 0xd800 && cp <= 0xdbff) {
                        uint32_t low;
                        if (p->end - p->p < 6 || p->p[0] != '\\' || p->p[1] != 'u' ||
                            !hex4(p->p + 2, &low) || low < 0xdc00 || low > 0xdfff) {
                            set_error(p, "json: bad surrogate pair");
                            return AGENT_ERR_INVALID;
                        }
                        p->p += 6;
                        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
                    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
                        set_error(p, "json: lone low surrogate");
                        return AGENT_ERR_INVALID;
                    }
                    if (string_put_utf8(p, cp) != AGENT_OK) {
                        return AGENT_ERR_NOMEM;
                    }
                    break;
                }
                default:
                    set_error(p, "json: unknown escape");
                    return AGENT_ERR_INVALID;
            }
            continue;
        }
        if (string_put_byte(p, (char)c) != AGENT_OK) {
            return AGENT_ERR_NOMEM;
        }
    }

    if (!closed) {
        set_error(p, "json: unterminated string");
        return AGENT_ERR_INVALID;
    }
    if (string_put_byte(p, '\0') != AGENT_OK) {
        return AGENT_ERR_NOMEM;
    }
    *out = p->doc->strings + start;
    *out_len = p->doc->string_used - start - 1;
    return AGENT_OK;
}

static json_value *parse_value(json_parser *p);

static json_value *parse_number(json_parser *p) {
    char tmp[64];
    size_t n = 0;
    char *endptr = NULL;
    json_value *v;
    double value;

    while (p->p < p->end && n + 1 < sizeof(tmp)) {
        char c = *p->p;
        if ((c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E') {
            tmp[n++] = c;
            p->p++;
        } else {
            break;
        }
    }
    tmp[n] = '\0';
    if (n == 0 || n + 1 >= sizeof(tmp)) {
        set_error(p, "json: bad number");
        return NULL;
    }
    value = strtod(tmp, &endptr);
    if (endptr == NULL || *endptr != '\0') {
        set_error(p, "json: bad number");
        return NULL;
    }
    v = alloc_node(p);
    if (!v) return NULL;
    v->type = JSON_NUMBER;
    v->u.number = value;
    return v;
}

static json_value *parse_string_value(json_parser *p) {
    const char *s = NULL;
    size_t len = 0;
    json_value *v;

    if (parse_string(p, &s, &len) != AGENT_OK) {
        return NULL;
    }
    v = alloc_node(p);
    if (!v) return NULL;
    v->type = JSON_STRING;
    v->u.string.ptr = s;
    v->u.string.len = len;
    return v;
}

static json_value *parse_object(json_parser *p) {
    json_value *v = alloc_node(p);
    json_member *tail = NULL;
    if (!v) return NULL;
    v->type = JSON_OBJECT;
    p->p++; /* { */
    skip_ws(p);
    if (p->p < p->end && *p->p == '}') {
        p->p++;
        return v;
    }
    for (;;) {
        const char *key = NULL;
        size_t key_len = 0;
        json_value *value;
        json_member *m;

        skip_ws(p);
        if (parse_string(p, &key, &key_len) != AGENT_OK) {
            (void)key_len;
            return NULL;
        }
        skip_ws(p);
        if (p->p >= p->end || *p->p != ':') {
            set_error(p, "json: expected ':'");
            return NULL;
        }
        p->p++;
        skip_ws(p);
        value = parse_value(p);
        if (!value) return NULL;

        m = alloc_member(p);
        if (!m) return NULL;
        m->key = key;
        m->value = value;
        if (tail) tail->next = m;
        else v->u.object.first = m;
        tail = m;
        v->u.object.count++;

        skip_ws(p);
        if (p->p < p->end && *p->p == ',') {
            p->p++;
            continue;
        }
        if (p->p < p->end && *p->p == '}') {
            p->p++;
            break;
        }
        set_error(p, "json: expected ',' or '}'");
        return NULL;
    }
    return v;
}

static json_value *parse_array(json_parser *p) {
    json_value *v = alloc_node(p);
    json_value *tail = NULL;
    if (!v) return NULL;
    v->type = JSON_ARRAY;
    p->p++; /* [ */
    skip_ws(p);
    if (p->p < p->end && *p->p == ']') {
        p->p++;
        return v;
    }
    for (;;) {
        json_value *item = parse_value(p);
        if (!item) return NULL;
        if (tail) tail->next = item;
        else v->u.array.first = item;
        tail = item;
        v->u.array.count++;

        skip_ws(p);
        if (p->p < p->end && *p->p == ',') {
            p->p++;
            continue;
        }
        if (p->p < p->end && *p->p == ']') {
            p->p++;
            break;
        }
        set_error(p, "json: expected ',' or ']'");
        return NULL;
    }
    return v;
}

static json_value *parse_value(json_parser *p) {
    json_value *v;

    skip_ws(p);
    if (p->p >= p->end) {
        set_error(p, "json: unexpected end of input");
        return NULL;
    }
    if (p->depth >= AGENT_JSON_MAX_DEPTH) {
        set_error(p, "json: nesting too deep");
        return NULL;
    }

    switch (*p->p) {
        case '{':
            p->depth++;
            v = parse_object(p);
            p->depth--;
            return v;
        case '[':
            p->depth++;
            v = parse_array(p);
            p->depth--;
            return v;
        case '"':
            return parse_string_value(p);
        case 't':
            if (p->end - p->p >= 4 && memcmp(p->p, "true", 4) == 0) {
                p->p += 4;
                v = alloc_node(p);
                if (!v) return NULL;
                v->type = JSON_BOOL;
                v->u.boolean = 1;
                return v;
            }
            set_error(p, "json: bad literal");
            return NULL;
        case 'f':
            if (p->end - p->p >= 5 && memcmp(p->p, "false", 5) == 0) {
                p->p += 5;
                v = alloc_node(p);
                if (!v) return NULL;
                v->type = JSON_BOOL;
                v->u.boolean = 0;
                return v;
            }
            set_error(p, "json: bad literal");
            return NULL;
        case 'n':
            if (p->end - p->p >= 4 && memcmp(p->p, "null", 4) == 0) {
                p->p += 4;
                v = alloc_node(p);
                if (!v) return NULL;
                v->type = JSON_NULL;
                return v;
            }
            set_error(p, "json: bad literal");
            return NULL;
        default:
            if (*p->p == '-' || (*p->p >= '0' && *p->p <= '9')) {
                return parse_number(p);
            }
            set_error(p, "json: unexpected character");
            return NULL;
    }
}

void json_doc_reset(json_doc *doc) {
    doc->node_count = 0;
    doc->member_count = 0;
    doc->string_used = 0;
    doc->error = NULL;
    doc->error_pos = 0;
    memset(doc->nodes, 0, sizeof(doc->nodes));
    memset(doc->members, 0, sizeof(doc->members));
    memset(doc->strings, 0, sizeof(doc->strings));
}

int json_parse(json_doc *doc, const char *text, size_t len) {
    json_parser p;
    json_value *root;

    if (!doc || (!text && len > 0)) {
        return AGENT_ERR_INVALID;
    }
    json_doc_reset(doc);
    p.doc = doc;
    p.start = text;
    p.p = text;
    p.end = text + len;
    p.depth = 0;

    /* A pure UTF-8 BOM is tolerated. */
    if (len >= 3 && (unsigned char)p.p[0] == 0xef &&
        (unsigned char)p.p[1] == 0xbb && (unsigned char)p.p[2] == 0xbf) {
        p.p += 3;
    }

    root = parse_value(&p);
    if (!root) {
        return AGENT_ERR_INVALID;
    }
    skip_ws(&p);
    if (p.p != p.end) {
        set_error(&p, "json: trailing characters");
        return AGENT_ERR_INVALID;
    }
    if (root != &doc->nodes[0]) {
        /* The first allocated node is always the document root. */
        return AGENT_ERR_INVALID;
    }
    return AGENT_OK;
}

const json_value *json_root(const json_doc *doc) {
    if (!doc || doc->node_count == 0) return NULL;
    return &doc->nodes[0];
}

const json_value *json_get(const json_value *object, const char *key) {
    const json_member *m;
    size_t key_len;
    if (!object || object->type != JSON_OBJECT || !key) return NULL;
    key_len = strlen(key);
    for (m = object->u.object.first; m; m = m->next) {
        if (strlen(m->key) == key_len && memcmp(m->key, key, key_len) == 0) {
            return m->value;
        }
    }
    return NULL;
}

const json_value *json_at(const json_value *array, size_t index) {
    const json_value *item;
    size_t i = 0;
    if (!array || array->type != JSON_ARRAY) return NULL;
    for (item = array->u.array.first; item; item = item->next) {
        if (i++ == index) return item;
    }
    return NULL;
}

size_t json_count(const json_value *array_or_object) {
    if (!array_or_object) return 0;
    if (array_or_object->type == JSON_ARRAY) return array_or_object->u.array.count;
    if (array_or_object->type == JSON_OBJECT) return array_or_object->u.object.count;
    return 0;
}

const char *json_string(const json_value *value, size_t *len) {
    if (!value || value->type != JSON_STRING) {
        if (len) *len = 0;
        return NULL;
    }
    if (len) *len = value->u.string.len;
    return value->u.string.ptr;
}

int64_t json_i64(const json_value *value, int64_t fallback) {
    if (!value || value->type != JSON_NUMBER) return fallback;
    return (int64_t)value->u.number;
}

double json_number(const json_value *value, double fallback) {
    if (!value || value->type != JSON_NUMBER) return fallback;
    return value->u.number;
}

int json_bool(const json_value *value, int fallback) {
    if (!value || value->type != JSON_BOOL) return fallback;
    return value->u.boolean;
}

int agent_json_escape(char *out, size_t cap, const char *in, size_t len) {
    size_t written = 0;
    size_t i;

    if (!out || cap == 0) return -1;
    for (i = 0; i < len; i++) {
        unsigned char c = (unsigned char)in[i];
        const char *replacement = NULL;
        char unicode_buf[7];
        size_t need;

        switch (c) {
            case '"': replacement = "\\\""; break;
            case '\\': replacement = "\\\\"; break;
            case '\b': replacement = "\\b"; break;
            case '\f': replacement = "\\f"; break;
            case '\n': replacement = "\\n"; break;
            case '\r': replacement = "\\r"; break;
            case '\t': replacement = "\\t"; break;
            default: break;
        }

        if (replacement) {
            need = 2;
        } else if (c < 0x20) {
            snprintf(unicode_buf, sizeof(unicode_buf), "\\u%04x", c);
            replacement = unicode_buf;
            need = 6;
        } else {
            need = 1;
        }

        if (written + need >= cap) {
            return -1;
        }
        if (replacement) {
            memcpy(out + written, replacement, need);
            written += need;
        } else {
            out[written++] = (char)c;
        }
    }
    out[written] = '\0';
    return (int)written;
}
