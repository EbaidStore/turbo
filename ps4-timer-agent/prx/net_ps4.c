/*
 * Orbis socket transport for the agent loop.
 *
 * The agent only talks to a numeric IPv4 address on the local network, so no
 * DNS resolver is involved. One request per connection, Connection: close.
 */
#include "shift/agent_config.h"
#include "shift/agent_types.h"

#include <orbis/Net.h>
#include <orbis/libkernel.h>

#include <string.h>

typedef struct {
    uint8_t sin_len;
    uint8_t sin_family;
    uint16_t sin_port;
    uint32_t sin_addr;
    char sin_zero[8];
} ps4_sockaddr_in;

/* FreeBSD socket option values used by Orbis. */
#define PS4_SOL_SOCKET 0xFFFF
#define PS4_SO_SNDTIMEO 0x1005
#define PS4_SO_RCVTIMEO 0x1006

static int ps4_socket_ready = 0;
static int ps4_timeout_ms = 2500;

void ps4_net_set_timeout(int ms) {
    if (ms > 0) {
        ps4_timeout_ms = ms;
    }
}

static void ps4_apply_timeout(OrbisNetId sock) {
    OrbisKernelTimeval tv;
    memset(&tv, 0, sizeof(tv));
    tv.tv_sec = ps4_timeout_ms / 1000;
    tv.tv_usec = (ps4_timeout_ms % 1000) * 1000;
    sceNetSetsockopt(sock, PS4_SOL_SOCKET, PS4_SO_SNDTIMEO, &tv, (OrbisNetSocklen_t)sizeof(tv));
    sceNetSetsockopt(sock, PS4_SOL_SOCKET, PS4_SO_RCVTIMEO, &tv, (OrbisNetSocklen_t)sizeof(tv));
}

int ps4_net_init(void) {
    int rc;
    if (ps4_socket_ready) return AGENT_OK;
    rc = sceNetInit();
    if (rc < 0) return AGENT_ERR_IO;
    ps4_socket_ready = 1;
    return AGENT_OK;
}

void ps4_net_shutdown(void) {
    if (!ps4_socket_ready) return;
    sceNetTerm();
    ps4_socket_ready = 0;
}

static int ps4_write_all(OrbisNetId sock, const char *data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        int32_t n = sceNetSend(sock, data + sent, len - sent, 0);
        if (n <= 0) return AGENT_ERR_IO;
        sent += (size_t)n;
    }
    return AGENT_OK;
}

int ps4_http_exchange(void *ctx, const char *host, int port,
                      const char *request, size_t request_len,
                      char *response, size_t response_cap, size_t *response_len) {
    uint8_t octets[4];
    ps4_sockaddr_in addr;
    OrbisNetId sock;
    size_t used = 0;
    uint32_t ip = 0;

    (void)ctx;
    if (!host || !request || !response || !response_len) return AGENT_ERR_INVALID;
    if (agent_config_ipv4_parse(host, octets) != AGENT_OK) return AGENT_ERR_INVALID;
    if (ps4_net_init() != AGENT_OK) return AGENT_ERR_IO;

    ip = ((uint32_t)octets[0] << 24) | ((uint32_t)octets[1] << 16) |
         ((uint32_t)octets[2] << 8) | (uint32_t)octets[3];

    memset(&addr, 0, sizeof(addr));
    addr.sin_len = (uint8_t)sizeof(addr);
    addr.sin_family = ORBIS_NET_AF_INET;
    addr.sin_port = sceNetHtons((uint16_t)port);
    addr.sin_addr = sceNetHtonl(ip);

    sock = sceNetSocket("shift-agent", ORBIS_NET_SOCK_STREAM, 0, 0);
    if (sock < 0) return AGENT_ERR_IO;

    ps4_apply_timeout(sock);

    if (sceNetConnect(sock, (const OrbisNetSockaddr *)&addr, (OrbisNetSocklen_t)sizeof(addr)) < 0) {
        sceNetSocketClose(sock);
        return AGENT_ERR_IO;
    }

    if (ps4_write_all(sock, request, request_len) != AGENT_OK) {
        sceNetSocketClose(sock);
        return AGENT_ERR_IO;
    }

    for (;;) {
        int32_t n;
        if (used + 1 >= response_cap) break;
        n = sceNetRecv(sock, response + used, response_cap - 1 - used, 0);
        if (n < 0) {
            sceNetSocketClose(sock);
            return AGENT_ERR_IO;
        }
        if (n == 0) break;
        used += (size_t)n;
    }

    sceNetSocketClose(sock);
    response[used] = '\0';
    *response_len = used;
    return AGENT_OK;
}
