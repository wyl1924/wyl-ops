// One read-only CPU temperature sample from the local AppleSMC service.
#include <IOKit/IOKitLib.h>
#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

// AppleSMC user-client ABI. Only query key metadata and read sensor bytes.
enum { SMC_CALL = 2, READ_BYTES = 5, READ_KEY_INFO = 9 };
typedef struct {
    uint32_t key;
    uint8_t versionAndLimits[24];
    uint32_t size, type;
    uint8_t attributes, padding[3];
    uint8_t result, status, command;
    uint32_t parameter;
    uint8_t bytes[32];
} SmcMessage;
_Static_assert(sizeof(SmcMessage) == 80, "Unexpected AppleSMC message layout");

static uint32_t fourcc(const char *s) {
    return ((uint32_t)s[0] << 24) | ((uint32_t)s[1] << 16) | ((uint32_t)s[2] << 8) | (uint32_t)s[3];
}

static bool query(io_connect_t connection, const SmcMessage *request, SmcMessage *response) {
    size_t size = sizeof(*response);
    kern_return_t rc = IOConnectCallStructMethod(connection, SMC_CALL, request, sizeof(*request), response, &size);
    return rc == KERN_SUCCESS && size == sizeof(*response) && response->result == 0;
}

static double readTemperature(io_connect_t connection, const char *key) {
    SmcMessage request = { .key = fourcc(key), .command = READ_KEY_INFO };
    SmcMessage info = {0}, data = {0};
    if (!query(connection, &request, &info)) return NAN;

    bool floating = info.type == fourcc("flt ") && info.size == sizeof(float);
    bool fixed = info.type == fourcc("sp78") && info.size == 2;
    if (!floating && !fixed) return NAN;

    request.command = READ_BYTES;
    request.size = info.size;
    if (!query(connection, &request, &data)) return NAN;
    if (floating) {
        float value;
        memcpy(&value, data.bytes, sizeof(value));
        return value;
    }
    // Intel sp78 is signed 8.8 fixed point, most significant byte first.
    return (int8_t)data.bytes[0] + data.bytes[1] / 256.0;
}

int main(void) {
    // Firmware aggregates avoid averaging inactive core sensors. Key references:
    // https://github.com/vladkens/macmon/issues/12
    // https://github.com/exelban/stats/blob/master/Modules/Sensors/values.swift
    static const struct { const char *key, *label; } sensors[] = {
#if defined(__x86_64__)
        { "TCAD", "CPU 封装" }, { "TC0D", "CPU 二极管" }, { "TC0F", "CPU 二极管（滤波）" },
#endif
        { "TCMb", "CPU 平均" }, { "TCMz", "CPU 最高" },
#if defined(__arm64__)
        { "Tp01", "CPU 核心" }, { "Te05", "CPU 核心" },
#else
        { "TC0C", "CPU 核心" }, { "TC1C", "CPU 核心" }, { "TC0P", "CPU 邻近" },
#endif
    };

    io_service_t service = IOServiceGetMatchingService(MACH_PORT_NULL, IOServiceMatching("AppleSMC"));
    if (service) {
        io_connect_t connection = IO_OBJECT_NULL;
        kern_return_t rc = IOServiceOpen(service, mach_task_self(), 0, &connection);
        IOObjectRelease(service);
        if (rc == KERN_SUCCESS) {
            for (size_t i = 0; i < sizeof(sensors) / sizeof(sensors[0]); ++i) {
                double temp = readTemperature(connection, sensors[i].key);
                // Ignore inactive sensors, firmware sentinels and invalid data.
                if (!isfinite(temp) || temp < 15 || temp > 125) continue;
                printf("{\"temperatureC\":%.1f,\"temperatureSource\":\"%s · SMC %s\"}\n",
                       temp, sensors[i].label, sensors[i].key);
                IOServiceClose(connection);
                return 0;
            }
            IOServiceClose(connection);
        }
    }
    puts("{\"temperatureC\":null,\"temperatureSource\":\"未检测到可读取的 CPU 温度传感器\"}");
    return 0;
}
