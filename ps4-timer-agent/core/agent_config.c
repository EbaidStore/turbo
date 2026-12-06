#include "shift/agent_config.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

void agent_config_defaults(agent_config *cfg) {
    memset(cfg, 0, sizeof(*cfg));
    agent_strlcpy(cfg->shop_name, "صالة", sizeof(cfg->shop_name));
    agent_strlcpy(cfg->lan_ip, "127.0.0.1", sizeof(cfg->lan_ip));
    cfg->lan_port = 8090;
    cfg->heartbeat_sec = 3;
    cfg->offline_after_sec = 30;
    cfg->request_timeout_ms = 2500;
    cfg->warn_sec = 300;
    cfg->lock_mode = AGENT_LOCK_OVERLAY;
    cfg->language = AGENT_LANG_AR;
    cfg->verify_server = 1;
    cfg->overlay_enabled = 1;
    cfg->input_block_enabled = 0;
}

static char *trim(char *s) {
    char *end;
    while (*s == ' ' || *s == '\t' || *s == '\r' || *s == '\n') s++;
    end = s + strlen(s);
    while (end > s && (end[-1] == ' ' || end[-1] == '\t' || end[-1] == '\r' || end[-1] == '\n')) {
        end--;
    }
    *end = '\0';
    return s;
}

static int parse_int(const char *text, long min, long max, int *out) {
    char *end = NULL;
    long value;
    if (!text || *text == '\0') return AGENT_ERR_INVALID;
    value = strtol(text, &end, 10);
    if (end == NULL || *end != '\0' || value < min || value > max) {
        return AGENT_ERR_INVALID;
    }
    *out = (int)value;
    return AGENT_OK;
}

int agent_config_ipv4_parse(const char *text, uint8_t out[4]) {
    int part = 0;
    const char *p = text;
    if (!text) return AGENT_ERR_INVALID;
    while (part < 4) {
        int value = 0;
        int digits = 0;
        while (*p >= '0' && *p <= '9') {
            value = value * 10 + (*p - '0');
            if (++digits > 3 || value > 255) return AGENT_ERR_INVALID;
            p++;
        }
        if (digits == 0) return AGENT_ERR_INVALID;
        out[part++] = (uint8_t)value;
        if (part < 4) {
            if (*p != '.') return AGENT_ERR_INVALID;
            p++;
        }
    }
    return (*p == '\0') ? AGENT_OK : AGENT_ERR_INVALID;
}

int agent_lock_mode_from_name(const char *name, agent_lock_mode *out) {
    if (!name || !out) return AGENT_ERR_INVALID;
    if (strcmp(name, "off") == 0) *out = AGENT_LOCK_OFF;
    else if (strcmp(name, "overlay") == 0) *out = AGENT_LOCK_OVERLAY;
    else if (strcmp(name, "input") == 0) *out = AGENT_LOCK_INPUT;
    else return AGENT_ERR_INVALID;
    return AGENT_OK;
}

const char *agent_lock_mode_name(agent_lock_mode mode) {
    switch (mode) {
        case AGENT_LOCK_OFF: return "off";
        case AGENT_LOCK_OVERLAY: return "overlay";
        case AGENT_LOCK_INPUT: return "input";
        default: return "off";
    }
}

const char *agent_language_code(agent_language lang) {
    return lang == AGENT_LANG_EN ? "en" : "ar";
}

int agent_config_load(agent_config *cfg, const char *text, size_t len,
                      char *err, size_t err_cap) {
    char line[512];
    size_t pos = 0;
    int line_no = 0;

    if (err && err_cap) err[0] = '\0';
    if (!cfg || (!text && len > 0)) {
        if (err) snprintf(err, err_cap, "config: invalid input");
        return AGENT_ERR_INVALID;
    }
    agent_config_defaults(cfg);

    while (pos < len) {
        size_t n = 0;
        char *s;
        char *eq;

        while (pos < len && text[pos] != '\n' && n + 1 < sizeof(line)) {
            line[n++] = text[pos++];
        }
        if (pos < len) pos++; /* consume newline */
        if (n + 1 >= sizeof(line)) {
            if (err) snprintf(err, err_cap, "config: line %d too long", line_no + 1);
            return AGENT_ERR_INVALID;
        }
        line[n] = '\0';
        line_no++;

        s = trim(line);
        if (*s == '\0' || *s == '#' || *s == ';') continue;

        eq = strchr(s, '=');
        if (!eq) {
            if (err) snprintf(err, err_cap, "config: line %d is not key=value", line_no);
            return AGENT_ERR_INVALID;
        }
        *eq = '\0';
        s = trim(s);
        {
            char *value = trim(eq + 1);
            int rc = AGENT_OK;

            if (strcmp(s, "device_id") == 0) {
                agent_strlcpy(cfg->device_id, value, sizeof(cfg->device_id));
            } else if (strcmp(s, "shop_name") == 0) {
                agent_strlcpy(cfg->shop_name, value, sizeof(cfg->shop_name));
            } else if (strcmp(s, "room_name") == 0) {
                agent_strlcpy(cfg->room_name, value, sizeof(cfg->room_name));
            } else if (strcmp(s, "device_number") == 0) {
                rc = parse_int(value, 1, 999, &cfg->device_number);
            } else if (strcmp(s, "lan_ip") == 0) {
                agent_strlcpy(cfg->lan_ip, value, sizeof(cfg->lan_ip));
            } else if (strcmp(s, "lan_port") == 0) {
                rc = parse_int(value, 1, 65535, &cfg->lan_port);
            } else if (strcmp(s, "secret_hex") == 0) {
                agent_strlcpy(cfg->secret_hex, value, sizeof(cfg->secret_hex));
            } else if (strcmp(s, "heartbeat_sec") == 0) {
                rc = parse_int(value, 2, 60, &cfg->heartbeat_sec);
            } else if (strcmp(s, "offline_after_sec") == 0) {
                rc = parse_int(value, 5, 600, &cfg->offline_after_sec);
            } else if (strcmp(s, "request_timeout_ms") == 0) {
                rc = parse_int(value, 500, 15000, &cfg->request_timeout_ms);
            } else if (strcmp(s, "warn_sec") == 0) {
                rc = parse_int(value, 30, 1800, &cfg->warn_sec);
            } else if (strcmp(s, "lock_mode") == 0) {
                rc = agent_lock_mode_from_name(value, &cfg->lock_mode);
            } else if (strcmp(s, "language") == 0) {
                if (strcmp(value, "ar") == 0) cfg->language = AGENT_LANG_AR;
                else if (strcmp(value, "en") == 0) cfg->language = AGENT_LANG_EN;
                else rc = AGENT_ERR_INVALID;
            } else if (strcmp(s, "verify_server") == 0) {
                rc = parse_int(value, 0, 1, &cfg->verify_server);
            } else if (strcmp(s, "overlay_enabled") == 0) {
                rc = parse_int(value, 0, 1, &cfg->overlay_enabled);
            } else if (strcmp(s, "input_block_enabled") == 0) {
                rc = parse_int(value, 0, 1, &cfg->input_block_enabled);
            } else {
                /* Forward compatible: ignore unknown keys. */
            }

            if (rc != AGENT_OK) {
                if (err) snprintf(err, err_cap, "config: bad value for '%s' on line %d", s, line_no);
                return AGENT_ERR_INVALID;
            }
        }
    }

    return agent_config_validate(cfg, err, err_cap);
}

int agent_config_validate(const agent_config *cfg, char *err, size_t err_cap) {
    uint8_t ip[4];
    size_t i;

    if (err && err_cap) err[0] = '\0';
    if (!cfg) return AGENT_ERR_INVALID;

    if (cfg->device_id[0] == '\0' || strlen(cfg->device_id) >= sizeof(cfg->device_id)) {
        if (err) snprintf(err, err_cap, "config: device_id is required (max %d chars)", AGENT_DEVICE_ID_MAX - 1);
        return AGENT_ERR_INVALID;
    }
    for (i = 0; cfg->device_id[i]; i++) {
        char c = cfg->device_id[i];
        if (!(isalnum((unsigned char)c) || c == '-' || c == '_' || c == '.')) {
            if (err) snprintf(err, err_cap, "config: device_id may only contain A-Z a-z 0-9 . _ -");
            return AGENT_ERR_INVALID;
        }
    }
    if (strlen(cfg->secret_hex) != 64 || !agent_hex_is_valid(cfg->secret_hex)) {
        if (err) snprintf(err, err_cap, "config: secret_hex must be 64 hex characters (32 bytes)");
        return AGENT_ERR_INVALID;
    }
    if (agent_config_ipv4_parse(cfg->lan_ip, ip) != AGENT_OK) {
        if (err) snprintf(err, err_cap, "config: lan_ip must be a dotted IPv4 address");
        return AGENT_ERR_INVALID;
    }
    if (cfg->device_number <= 0) {
        if (err) snprintf(err, err_cap, "config: device_number must be 1..999");
        return AGENT_ERR_INVALID;
    }
    if (cfg->heartbeat_sec < 2 || cfg->heartbeat_sec > 60) {
        if (err) snprintf(err, err_cap, "config: heartbeat_sec must be 2..60");
        return AGENT_ERR_INVALID;
    }
    if (cfg->warn_sec < 30 || cfg->warn_sec > 1800) {
        if (err) snprintf(err, err_cap, "config: warn_sec must be 30..1800");
        return AGENT_ERR_INVALID;
    }
    return AGENT_OK;
}
