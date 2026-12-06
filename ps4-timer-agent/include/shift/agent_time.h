#ifndef SHIFT_AGENT_TIME_H
#define SHIFT_AGENT_TIME_H

#include <stddef.h>
#include <stdint.h>

/* Formats a duration as HH:MM:SS. Negative values become 00:00:00. */
void agent_format_duration(int64_t seconds, char *out, size_t cap);

/* Formats a wall-clock Unix timestamp as HH:MM in the given UTC offset. */
void agent_format_hhmm(int64_t unix_ts, int utc_offset_minutes, char *out, size_t cap);

#endif /* SHIFT_AGENT_TIME_H */
