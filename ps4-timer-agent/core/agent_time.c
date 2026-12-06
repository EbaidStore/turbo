#include "shift/agent_time.h"

#include <stdio.h>

void agent_format_duration(int64_t seconds, char *out, size_t cap) {
    int64_t hours;
    int64_t minutes;
    int64_t secs;

    if (!out || cap == 0) return;
    if (seconds < 0) seconds = 0;
    hours = seconds / 3600;
    minutes = (seconds % 3600) / 60;
    secs = seconds % 60;
    snprintf(out, cap, "%02lld:%02lld:%02lld",
             (long long)hours, (long long)minutes, (long long)secs);
}

void agent_format_hhmm(int64_t unix_ts, int utc_offset_minutes, char *out, size_t cap) {
    int64_t local;
    int64_t hours;
    int64_t minutes;

    if (!out || cap == 0) return;
    local = unix_ts + (int64_t)utc_offset_minutes * 60;
    if (local < 0) local = 0;
    hours = (local % 86400) / 3600;
    minutes = (local % 3600) / 60;
    snprintf(out, cap, "%02lld:%02lld", (long long)hours, (long long)minutes);
}
