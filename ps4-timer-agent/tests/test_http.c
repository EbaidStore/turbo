#include "test_util.h"

#include "shift/agent_http.h"

void test_http(void) {
    char request[1024];
    char value[128];
    const char *body = "{\"hello\":1}";
    agent_http_header headers[2];
    agent_http_response resp;

    headers[0].name = "X-Device-Id";
    headers[0].value = "PS4-DEMO-01";
    headers[1].name = "X-Signature";
    headers[1].value = "abcd";

    CHECK(agent_http_build_request(request, sizeof(request), "POST", "/agent/v1/heartbeat",
                                   "192.168.1.10:8090", "application/json", body,
                                   headers, 2) == AGENT_OK);
    CHECK(strncmp(request, "POST /agent/v1/heartbeat HTTP/1.1\r\n",
                  strlen("POST /agent/v1/heartbeat HTTP/1.1\r\n")) == 0);
    CHECK(strstr(request, "Host: 192.168.1.10:8090\r\n") != NULL);
    CHECK(strstr(request, "Content-Type: application/json\r\n") != NULL);
    CHECK(strstr(request, "Content-Length: 11\r\n") != NULL);
    CHECK(strstr(request, "Connection: close\r\n") != NULL);
    CHECK(strstr(request, "X-Device-Id: PS4-DEMO-01\r\n") != NULL);
    CHECK(strstr(request, "\r\n\r\n{\"hello\":1}") != NULL);

    CHECK(agent_http_build_request(request, 32, "POST", "/x", "h", NULL, body, NULL, 0) == AGENT_ERR_OVERFLOW);

    {
        const char *raw = "HTTP/1.1 200 OK\r\n"
                          "Content-Type: application/json\r\n"
                          "Content-Length: 11\r\n"
                          "X-Server-Timestamp: 1765000000\r\n"
                          "\r\n"
                          "{\"ok\":true}xx";
        CHECK(agent_http_parse_response(raw, strlen(raw), &resp) == AGENT_OK);
        CHECK_I64(resp.status, 200);
                {
            char body_copy[32];
            memcpy(body_copy, resp.body, resp.body_len);
            body_copy[resp.body_len] = '\0';
            CHECK_STR_EQ(body_copy, "{\"ok\":true}");
        }
        CHECK(agent_http_header_get(&resp, "content-length", value, sizeof(value)) == AGENT_OK);
        CHECK_STR_EQ(value, "11");
        CHECK(agent_http_header_get(&resp, "x-server-timestamp", value, sizeof(value)) == AGENT_OK);
        CHECK_STR_EQ(value, "1765000000");
        CHECK(agent_http_header_get(&resp, "missing", value, sizeof(value)) != AGENT_OK);
    }

    {
        const char *raw = "HTTP/1.1 204 No Content\r\n\r\n";
        CHECK(agent_http_parse_response(raw, strlen(raw), &resp) == AGENT_OK);
        CHECK_I64(resp.status, 204);
        CHECK_I64(resp.body_len, 0);
    }

    {
        const char *raw = "HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\n{}";
        CHECK(agent_http_parse_response(raw, strlen(raw), &resp) == AGENT_ERR_INVALID);
    }

    {
        const char *raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nabcd\r\n0\r\n\r\n";
        CHECK(agent_http_parse_response(raw, strlen(raw), &resp) == AGENT_ERR_UNSUPPORTED);
    }

    {
        const char *raw = "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 2\r\n\r\nno";
        CHECK(agent_http_parse_response(raw, strlen(raw), &resp) == AGENT_OK);
        CHECK_I64(resp.status, 500);
        CHECK_I64(resp.body_len, 2);
        CHECK(agent_http_header_get(&resp, "content-length", value, sizeof(value)) == AGENT_OK);
        CHECK_STR_EQ(value, "2");
    }

    CHECK(agent_http_parse_response("garbage", 7, &resp) == AGENT_ERR_INVALID);
    CHECK(agent_http_parse_response("HTTP/1.1 200 OK\r\n", 17, &resp) == AGENT_ERR_INVALID);
}
