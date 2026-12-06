#include "test_util.h"

#include "shift/agent_json.h"

void test_json(void) {
    static json_doc doc;
    const char *text =
        "{\"ok\":true,\"server_ts\":1765000000,\"commands\":["
        "{\"id\":\"c1\",\"type\":\"session.start\",\"planned_minutes\":45},"
        "{\"id\":\"c2\",\"type\":\"session.extend\",\"add_minutes\":15}],"
        "\"name\":\"\\u0645\\u0631\\u062d\\u0628\\u0627\","
        "\"emoji\":\"\\ud83d\\ude00\",\"ratio\":1.5,\"none\":null}";
    const json_value *root;
    const json_value *commands;
    const json_value *first;
    const char *s;
    size_t len = 0;
    char escaped[128];
    int n;

    CHECK(json_parse(&doc, text, strlen(text)) == AGENT_OK);
    root = json_root(&doc);
    CHECK(root && root->type == JSON_OBJECT);
    CHECK(json_bool(json_get(root, "ok"), 0) == 1);
    CHECK_I64(json_i64(json_get(root, "server_ts"), 0), 1765000000);
    CHECK(json_get(root, "none") && json_get(root, "none")->type == JSON_NULL);
    CHECK(json_number(json_get(root, "ratio"), 0) > 1.49);

    s = json_string(json_get(root, "name"), &len);
    CHECK(s != NULL);
    CHECK_I64(len, 10);
    CHECK_STR_EQ(s, "مرحبا");

    s = json_string(json_get(root, "emoji"), &len);
    CHECK(s != NULL && len == 4);
    CHECK((unsigned char)s[0] == 0xf0 && (unsigned char)s[1] == 0x9f);

    commands = json_get(root, "commands");
    CHECK(commands && commands->type == JSON_ARRAY);
    CHECK_I64(json_count(commands), 2);
    first = json_at(commands, 0);
    CHECK_STR_EQ(json_string(json_get(first, "type"), &len), "session.start");
    CHECK_I64(json_i64(json_get(first, "planned_minutes"), 0), 45);

    CHECK(json_at(commands, 2) == NULL);
    CHECK(json_get(root, "missing") == NULL);

    n = agent_json_escape(escaped, sizeof(escaped), "a\"b\n\tمرحبا", strlen("a\"b\n\tمرحبا"));
    CHECK(n > 0);
    CHECK_STR_EQ(escaped, "a\\\"b\\n\\tمرحبا");

    CHECK(json_parse(&doc, "{\"a\":1} trailing", strlen("{\"a\":1} trailing")) == AGENT_ERR_INVALID);
    CHECK(json_parse(&doc, "{\"a\":}", 6) == AGENT_ERR_INVALID);
    CHECK(json_parse(&doc, "[\"unterminated]", 15) == AGENT_ERR_INVALID);
    CHECK(json_parse(&doc, "", 0) == AGENT_ERR_INVALID);
    CHECK(json_parse(&doc, "{\"a\":1,}", 8) == AGENT_ERR_INVALID);

    CHECK(json_parse(&doc, "[]", 2) == AGENT_OK);
    CHECK(json_root(&doc)->type == JSON_ARRAY);
    CHECK_I64(json_count(json_root(&doc)), 0);
}
