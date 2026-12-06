#include "test_util.h"

#include "shift/agent_json.h"
#include "shift/agent_protocol.h"
#include "shift/agent_runtime.h"

static const char *kHeartbeat =
    "{\"ok\":true,\"server_ts\":1765000300,\"config_rev\":4,"
    "\"session\":{\"session_id\":\"s1\",\"state\":\"running\",\"remaining_sec\":2400},"
    "\"commands\":["
    "{\"id\":\"cmd-1\",\"seq\":11,\"type\":\"session.start\",\"session_id\":\"s1\","
    "\"planned_minutes\":45,\"rate_minor\":2500,\"currency\":\"EGP\","
    "\"customer\":\"\\u0623\\u062d\\u0645\\u062f\"},"
    "{\"id\":\"cmd-2\",\"seq\":12,\"type\":\"agent.config\",\"warn_sec\":600,"
    "\"lock_mode\":\"off\"},"
    "{\"id\":\"cmd-3\",\"seq\":13,\"type\":\"made.up\"}]}";

void test_protocol(void) {
    static json_doc doc;
    agent_heartbeat hb;
    agent_command cmd;
    char err[160];
    char json[1024];
    const json_value *root;
    size_t len = 0;

    CHECK(agent_heartbeat_parse(&doc, kHeartbeat, strlen(kHeartbeat), &hb, err, sizeof(err)) == AGENT_OK);
    CHECK(hb.ok == 1);
    CHECK_I64(hb.server_ts, 1765000300);
    CHECK_I64(hb.config_rev, 4);
    CHECK(hb.has_session == 1);
    CHECK_STR_EQ(hb.session_id, "s1");
    CHECK_STR_EQ(hb.session_state, "running");
    CHECK_I64(hb.remaining_sec, 2400);
    CHECK_I64(hb.command_count, 2);
    CHECK_I64(hb.parse_skipped, 1);
    CHECK(hb.commands[0].type == AGENT_CMD_START);
    CHECK_STR_EQ(hb.commands[0].session_id, "s1");
    CHECK_I64(hb.commands[0].seq, 11);
    CHECK_I64(hb.commands[0].planned_minutes, 45);
    CHECK_I64(hb.commands[0].rate_minor, 2500);
    CHECK_STR_EQ(hb.commands[0].customer, "أحمد");
    CHECK(hb.commands[1].has_warn_sec && hb.commands[1].warn_sec == 600);
    CHECK(hb.commands[1].has_lock_mode && hb.commands[1].lock_mode == AGENT_LOCK_OFF);

    CHECK(agent_heartbeat_parse(&doc, "{\"ok\":false}", strlen("{\"ok\":false}"), &hb, err, sizeof(err)) == AGENT_ERR_AUTH);
    CHECK(agent_heartbeat_parse(&doc, "not json", strlen("not json"), &hb, err, sizeof(err)) == AGENT_ERR_INVALID);
    CHECK(strstr(err, "heartbeat") != NULL);

    {
        const char *bad = "{\"id\":\"x\",\"type\":\"session.start\",\"warn_sec\":5}";
        CHECK(json_parse(&doc, bad, strlen(bad)) == AGENT_OK);
        CHECK(agent_command_parse(json_root(&doc), &cmd, err, sizeof(err)) == AGENT_ERR_INVALID);
        CHECK(strstr(err, "warn_sec") != NULL);
    }
    {
        const char *missing_id = "{\"type\":\"session.start\"}";
        CHECK(json_parse(&doc, missing_id, strlen(missing_id)) == AGENT_OK);
        CHECK(agent_command_parse(json_root(&doc), &cmd, err, sizeof(err)) == AGENT_ERR_INVALID);
    }
    {
        const char *alias = "{\"id\":\"x\",\"type\":\"extend\",\"add_minutes\":15}";
        CHECK(json_parse(&doc, alias, strlen(alias)) == AGENT_OK);
        CHECK(agent_command_parse(json_root(&doc), &cmd, err, sizeof(err)) == AGENT_OK);
        CHECK(cmd.type == AGENT_CMD_EXTEND);
        CHECK_I64(cmd.add_minutes, 15);
    }
    CHECK_STR_EQ(agent_command_type_name(AGENT_CMD_START), "session.start");

    {
        agent_heartbeat_request req;
        memset(&req, 0, sizeof(req));
        req.device_id = "PS4-DEMO-01";
        req.state_name = agent_state_name(AGENT_STATE_RUNNING);
        req.session_id = "s1";
        req.remaining_sec = 1234;
        req.last_seq = 9;
        req.local_ts = 1765000000;
        CHECK(agent_heartbeat_request_json(&req, json, sizeof(json)) == AGENT_OK);
        CHECK(json_parse(&doc, json, strlen(json)) == AGENT_OK);
        root = json_root(&doc);
        CHECK_I64(json_i64(json_get(root, "protocol"), 0), AGENT_PROTOCOL_VERSION);
        CHECK_STR_EQ(json_string(json_get(root, "device_id"), &len), "PS4-DEMO-01");
        CHECK_STR_EQ(json_string(json_get(root, "state"), &len), "running");
        CHECK_I64(json_i64(json_get(root, "remaining_sec"), 0), 1234);
        CHECK(json_bool(json_get(root, "offline"), 1) == 0);
    }

    {
        agent_ack acks[2];
        memset(acks, 0, sizeof(acks));
        agent_strlcpy(acks[0].id, "cmd-1", sizeof(acks[0].id));
        acks[0].seq = 11;
        acks[0].status = "applied";
        acks[0].state = AGENT_STATE_RUNNING;
        acks[0].remaining_sec = 2400;
        acks[0].at = 1765000300;
        agent_strlcpy(acks[1].id, "cmd-2", sizeof(acks[1].id));
        acks[1].seq = 12;
        acks[1].status = "rejected";
        acks[1].state = AGENT_STATE_RUNNING;
        CHECK(agent_ack_batch_json("PS4-DEMO-01", acks, 2, json, sizeof(json)) == AGENT_OK);
        CHECK(json_parse(&doc, json, strlen(json)) == AGENT_OK);
        root = json_root(&doc);
        CHECK_STR_EQ(json_string(json_get(root, "device_id"), &len), "PS4-DEMO-01");
        CHECK_I64(json_count(json_get(root, "acks")), 2);
        CHECK_STR_EQ(json_string(json_get(json_at(json_get(root, "acks"), 0), "status"), &len), "applied");
        CHECK_STR_EQ(json_string(json_get(json_at(json_get(root, "acks"), 1), "status"), &len), "rejected");
    }

    CHECK(agent_event_json("PS4-DEMO-01", "session.started", "s1", 1765000000,
                           json, sizeof(json)) == AGENT_OK);
    CHECK(json_parse(&doc, json, strlen(json)) == AGENT_OK);
    CHECK_STR_EQ(json_string(json_get(json_root(&doc), "type"), &len), "session.started");

    CHECK(agent_event_json("dev", "type", "detail", 1, json, 4) == AGENT_ERR_OVERFLOW);
    CHECK(agent_heartbeat_request_json(NULL, json, sizeof(json)) == AGENT_ERR_INVALID);
}
