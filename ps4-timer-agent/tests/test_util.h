#ifndef SHIFT_TEST_UTIL_H
#define SHIFT_TEST_UTIL_H

#include <stdint.h>
#include <stdio.h>
#include <string.h>

extern int g_checks;
extern int g_failures;

#define CHECK(cond)                                                            \
    do {                                                                       \
        g_checks++;                                                            \
        if (!(cond)) {                                                         \
            g_failures++;                                                      \
            printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);             \
        }                                                                      \
    } while (0)

#define CHECK_STR_EQ(actual, expected)                                         \
    do {                                                                       \
        const char *a_ = (actual);                                             \
        const char *e_ = (expected);                                           \
        g_checks++;                                                            \
        if (!a_ || !e_ || strcmp(a_, e_) != 0) {                               \
            g_failures++;                                                      \
            printf("FAIL %s:%d: expected \"%s\", got \"%s\"\n",                \
                   __FILE__, __LINE__, e_ ? e_ : "(null)",                     \
                   a_ ? a_ : "(null)");                                        \
        }                                                                      \
    } while (0)

#define CHECK_I64(actual, expected)                                            \
    do {                                                                       \
        int64_t a_ = (int64_t)(actual);                                        \
        int64_t e_ = (int64_t)(expected);                                      \
        g_checks++;                                                            \
        if (a_ != e_) {                                                        \
            g_failures++;                                                      \
            printf("FAIL %s:%d: expected %lld, got %lld\n",                    \
                   __FILE__, __LINE__, (long long)e_, (long long)a_);          \
        }                                                                      \
    } while (0)

void test_crypto(void);
void test_json(void);
void test_config(void);
void test_runtime(void);
void test_protocol(void);
void test_http(void);
void test_time(void);
void test_loop(void);

#endif /* SHIFT_TEST_UTIL_H */
