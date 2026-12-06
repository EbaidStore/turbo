#include "test_util.h"

#include "shift/agent_time.h"

void test_time(void) {
    char buffer[32];

    agent_format_duration(0, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "00:00:00");

    agent_format_duration(59, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "00:00:59");

    agent_format_duration(3600, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "01:00:00");

    agent_format_duration(3661, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "01:01:01");

    agent_format_duration(-10, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "00:00:00");

    agent_format_duration(360000, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "100:00:00");

    /* 2026-01-01T00:00:00Z + 120 minutes = 02:00 */
    agent_format_hhmm(1767225600LL, 120, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "02:00");

    agent_format_hhmm(1767225600LL, 0, buffer, sizeof(buffer));
    CHECK_STR_EQ(buffer, "00:00");
}
