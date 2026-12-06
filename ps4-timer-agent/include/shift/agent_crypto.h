/*
 * SHA-256, HMAC-SHA256 and the request signing scheme shared by the PRX
 * agent and the local bridge. No external crypto library is required.
 */
#ifndef SHIFT_AGENT_CRYPTO_H
#define SHIFT_AGENT_CRYPTO_H

#include "shift/agent_types.h"

#include <stddef.h>
#include <stdint.h>

#define AGENT_SHA256_LEN 32
#define AGENT_SHA256_HEX_LEN 65

typedef struct {
    uint32_t state[8];
    uint64_t total_bytes;
    uint8_t block[64];
    size_t block_len;
} agent_sha256_ctx;

void agent_sha256_init(agent_sha256_ctx *ctx);
void agent_sha256_update(agent_sha256_ctx *ctx, const void *data, size_t len);
void agent_sha256_final(agent_sha256_ctx *ctx, uint8_t out[AGENT_SHA256_LEN]);
void agent_sha256(const void *data, size_t len, uint8_t out[AGENT_SHA256_LEN]);

void agent_hmac_sha256(const uint8_t *key, size_t key_len,
                       const void *data, size_t data_len,
                       uint8_t out[AGENT_SHA256_LEN]);

void agent_hex_encode(const uint8_t *in, size_t in_len, char *out);
int agent_hex_decode(const char *hex, uint8_t *out, size_t out_cap, size_t *out_len);
int agent_hex_is_valid(const char *hex);

/*
 * Canonical string signed for every request:
 *
 *   METHOD \n PATH \n DEVICE_ID \n TIMESTAMP \n NONCE \n SHA256_HEX(BODY)
 *
 * METHOD is the HTTP verb for agent requests and the literal "STATUS" for
 * backend responses. The signature is lowercase hex HMAC-SHA256.
 */
void agent_auth_canonical(char *out, size_t cap,
                          const char *method, const char *path,
                          const char *device_id, const char *timestamp,
                          const char *nonce, const char *body, size_t body_len);

int agent_auth_sign(const uint8_t *secret, size_t secret_len,
                    const char *method, const char *path,
                    const char *device_id, const char *timestamp,
                    const char *nonce, const char *body, size_t body_len,
                    char out_hex[AGENT_SHA256_HEX_LEN]);

/* Constant-time comparison of two equal-length hex signatures. */
int agent_auth_signature_equal(const char *a, const char *b);

/* 1 when |now - ts| <= skew_sec. */
int agent_auth_timestamp_ok(int64_t now, int64_t ts, int64_t skew_sec);

#endif /* SHIFT_AGENT_CRYPTO_H */
