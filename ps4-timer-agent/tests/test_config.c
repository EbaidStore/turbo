#include "test_util.h"

#include "shift/agent_config.h"

void test_config(void) {
    agent_config cfg;
    char err[160];
    const char *good =
        "# demo device\n"
        "device_id=PS4-DEMO-01\n"
        "shop_name=جيم زون\n"
        "device_number=7\n"
        "room_name=الصالة الرئيسية\n"
        "lan_ip=192.168.1.10\n"
        "lan_port=8090\n"
        "secret_hex=00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff\n"
        "heartbeat_sec=3\n"
        "offline_after_sec=30\n"
        "request_timeout_ms=2500\n"
        "warn_sec=300\n"
        "lock_mode=overlay\n"
        "language=ar\n"
        "verify_server=1\n"
        "future_key=ignored\n";

    CHECK(agent_config_load(&cfg, good, strlen(good), err, sizeof(err)) == AGENT_OK);
    CHECK_STR_EQ(cfg.device_id, "PS4-DEMO-01");
    CHECK_STR_EQ(cfg.shop_name, "جيم زون");
    CHECK_I64(cfg.device_number, 7);
    CHECK_STR_EQ(cfg.lan_ip, "192.168.1.10");
    CHECK_I64(cfg.lan_port, 8090);
    CHECK_I64(cfg.heartbeat_sec, 3);
    CHECK(cfg.lock_mode == AGENT_LOCK_OVERLAY);
    CHECK(cfg.language == AGENT_LANG_AR);
    CHECK(cfg.verify_server == 1);
    CHECK(strlen(cfg.secret_hex) == 64);

    CHECK(agent_config_load(&cfg, "device_number=3\n", 16, err, sizeof(err)) != AGENT_OK);
    CHECK(strstr(err, "device_id") != NULL);

    CHECK(agent_config_load(&cfg,
        "device_id=PS4-1\ndevice_number=1\nlan_ip=192.168.1.10\n"
        "secret_hex=00112233445566778899aabbccddeeff00112233445566778899aabbccddeefg\n",
        strlen("device_id=PS4-1\ndevice_number=1\nlan_ip=192.168.1.10\n"
               "secret_hex=00112233445566778899aabbccddeeff00112233445566778899aabbccddeefg\n"),
        err, sizeof(err)) != AGENT_OK);

    CHECK(agent_config_load(&cfg,
        "device_id=PS4-1\ndevice_number=1\nlan_ip=999.1.1.1\n"
        "secret_hex=00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff\n",
        strlen("device_id=PS4-1\ndevice_number=1\nlan_ip=999.1.1.1\n"
               "secret_hex=00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff\n"),
        err, sizeof(err)) != AGENT_OK);
    CHECK(strstr(err, "lan_ip") != NULL);

    CHECK(agent_config_load(&cfg, "device_id=PS4-1\nlan_port=70000\n",
                            strlen("device_id=PS4-1\nlan_port=70000\n"), err, sizeof(err)) != AGENT_OK);
    CHECK(agent_config_load(&cfg, "device_id=PS4-1\nlock_mode=magic\n",
                            strlen("device_id=PS4-1\nlock_mode=magic\n"), err, sizeof(err)) != AGENT_OK);
    CHECK(agent_config_load(&cfg, "device_id=PS4 1\n",
                            strlen("device_id=PS4 1\n"), err, sizeof(err)) != AGENT_OK);

    {
        uint8_t ip[4];
        CHECK(agent_config_ipv4_parse("10.0.0.255", ip) == AGENT_OK);
        CHECK(ip[0] == 10 && ip[1] == 0 && ip[2] == 0 && ip[3] == 255);
        CHECK(agent_config_ipv4_parse("10.0.0", ip) != AGENT_OK);
        CHECK(agent_config_ipv4_parse("10.0.0.256", ip) != AGENT_OK);
        CHECK(agent_config_ipv4_parse("10..0.1", ip) != AGENT_OK);
    }

    agent_config_defaults(&cfg);
    CHECK(cfg.lan_port == 8090);
    CHECK(cfg.warn_sec == 300);
    CHECK(cfg.lock_mode == AGENT_LOCK_OVERLAY);
    CHECK(cfg.input_block_enabled == 0);

    CHECK(agent_lock_mode_from_name("off", &cfg.lock_mode) == AGENT_OK && cfg.lock_mode == AGENT_LOCK_OFF);
    CHECK(agent_lock_mode_from_name("input", &cfg.lock_mode) == AGENT_OK && cfg.lock_mode == AGENT_LOCK_INPUT);
    CHECK(agent_lock_mode_from_name("nope", &cfg.lock_mode) != AGENT_OK);
    CHECK_STR_EQ(agent_lock_mode_name(AGENT_LOCK_OVERLAY), "overlay");
    CHECK_STR_EQ(agent_language_code(AGENT_LANG_EN), "en");
}
