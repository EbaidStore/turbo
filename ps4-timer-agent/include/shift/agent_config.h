#ifndef SHIFT_AGENT_CONFIG_H
#define SHIFT_AGENT_CONFIG_H

#include "shift/agent_types.h"
#include "shift/agent_crypto.h"

typedef struct {
    char device_id[AGENT_DEVICE_ID_MAX];
    char shop_name[AGENT_SHOP_NAME_MAX];
    int device_number;
    char room_name[AGENT_ROOM_NAME_MAX];

    /* Backend on the local network. IP only: the agent has no DNS resolver. */
    char lan_ip[AGENT_IP_MAX];
    int lan_port;

    /* 32-byte pre-shared key, lowercase/uppercase hex (64 characters). */
    char secret_hex[AGENT_SECRET_HEX_MAX];

    int heartbeat_sec;
    int offline_after_sec;
    int request_timeout_ms;
    int warn_sec;

    agent_lock_mode lock_mode;
    agent_language language;
    int verify_server;
    int overlay_enabled;
    int input_block_enabled;
} agent_config;

void agent_config_defaults(agent_config *cfg);

/*
 * Parses a key=value file. Unknown keys are ignored so newer backends can ship
 * extra settings. Returns AGENT_OK or AGENT_ERR_INVALID with a message that
 * includes the 1-based line number.
 */
int agent_config_load(agent_config *cfg, const char *text, size_t len,
                      char *err, size_t err_cap);

int agent_config_validate(const agent_config *cfg, char *err, size_t err_cap);

int agent_config_ipv4_parse(const char *text, uint8_t out[4]);
int agent_lock_mode_from_name(const char *name, agent_lock_mode *out);
const char *agent_lock_mode_name(agent_lock_mode mode);
const char *agent_language_code(agent_language lang);

#endif /* SHIFT_AGENT_CONFIG_H */
