/*
 * Minimal fixed-pool JSON parser used by the agent.
 *
 * The parser supports the subset the wire protocol needs: objects, arrays,
 * strings with escapes (including \uXXXX), numbers, booleans and null.
 * It never allocates on the heap; callers provide a json_doc workspace.
 */
#ifndef SHIFT_AGENT_JSON_H
#define SHIFT_AGENT_JSON_H

#include "shift/agent_types.h"

#include <stddef.h>
#include <stdint.h>

#define AGENT_JSON_MAX_NODES 192
#define AGENT_JSON_MAX_MEMBERS 192
#define AGENT_JSON_MAX_STRING 6144
#define AGENT_JSON_MAX_DEPTH 16

typedef enum {
    JSON_NULL = 0,
    JSON_BOOL,
    JSON_NUMBER,
    JSON_STRING,
    JSON_ARRAY,
    JSON_OBJECT
} json_type;

typedef struct json_value json_value;
typedef struct json_member json_member;

struct json_value {
    json_type type;
    json_value *next; /* sibling inside the containing array/object */
    union {
        int boolean;
        double number;
        struct {
            const char *ptr;
            size_t len;
        } string;
        struct {
            json_value *first;
            size_t count;
        } array;
        struct {
            json_member *first;
            size_t count;
        } object;
    } u;
};

struct json_member {
    const char *key;
    json_value *value;
    json_member *next;
};

typedef struct {
    json_value nodes[AGENT_JSON_MAX_NODES];
    size_t node_count;
    json_member members[AGENT_JSON_MAX_MEMBERS];
    size_t member_count;
    char strings[AGENT_JSON_MAX_STRING];
    size_t string_used;
    const char *error;
    size_t error_pos;
} json_doc;

void json_doc_reset(json_doc *doc);

/* Returns AGENT_OK or an error code; doc->error/error_pos describe failures. */
int json_parse(json_doc *doc, const char *text, size_t len);

const json_value *json_root(const json_doc *doc);
const json_value *json_get(const json_value *object, const char *key);
const json_value *json_at(const json_value *array, size_t index);
size_t json_count(const json_value *array_or_object);

const char *json_string(const json_value *value, size_t *len);
int64_t json_i64(const json_value *value, int64_t fallback);
double json_number(const json_value *value, double fallback);
int json_bool(const json_value *value, int fallback);

/*
 * Escapes a UTF-8 string for placement inside a JSON string literal.
 * Returns the number of bytes written (excluding NUL), or -1 on overflow.
 */
int agent_json_escape(char *out, size_t cap, const char *in, size_t len);

#endif /* SHIFT_AGENT_JSON_H */
