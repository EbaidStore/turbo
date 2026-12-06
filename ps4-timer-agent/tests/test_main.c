#include "test_util.h"

int g_checks = 0;
int g_failures = 0;

int main(void) {
    test_crypto();
    test_json();
    test_config();
    test_runtime();
    test_protocol();
    test_http();
    test_time();
    test_loop();

    printf("%d checks, %d failures\n", g_checks, g_failures);
    return g_failures == 0 ? 0 : 1;
}
