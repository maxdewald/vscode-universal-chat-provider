// Stand-in for pvrecorder's pv_recorder.node used only by generate-showcase.mjs: it "records" the 16 kHz
// mono PCM file named by UCP_SHOWCASE_DICTATION_AUDIO, so the showcase dictates without a microphone or speakers.
#include <node_api.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

static int16_t *samples;
static size_t sample_count;
static size_t position;
static uint32_t noise = 1;

static void load_samples(void) {
  free(samples);
  samples = NULL;
  sample_count = position = 0;
  const char *path = getenv("UCP_SHOWCASE_DICTATION_AUDIO");
  FILE *file = path ? fopen(path, "rb") : NULL;
  if (!file)
    return;
  fseek(file, 0, SEEK_END);
  long size = ftell(file);
  fseek(file, 0, SEEK_SET);
  samples = malloc(size > 0 ? (size_t)size : 1);
  sample_count = fread(samples, sizeof(int16_t), (size_t)size / sizeof(int16_t), file);
  fclose(file);
}

// A faint noise floor keeps the extension's microphone warm-up check from waiting on digital silence.
static int16_t next_sample(void) {
  noise = noise * 1664525u + 1013904223u;
  int16_t floor = (int16_t)((noise >> 29) & 3) - 1;
  return position < sample_count ? samples[position++] : floor;
}

static napi_value number(napi_env env, int32_t value) {
  napi_value result;
  napi_create_int32(env, value, &result);
  return result;
}

static napi_value get_available_devices(napi_env env, napi_callback_info info) {
  napi_value devices, name;
  napi_create_array_with_length(env, 1, &devices);
  napi_create_string_utf8(env, "Showcase voice", NAPI_AUTO_LENGTH, &name);
  napi_set_element(env, devices, 0, name);
  return devices;
}

static napi_value init(napi_env env, napi_callback_info info) {
  napi_value result;
  napi_create_object(env, &result);
  napi_set_named_property(env, result, "handle", number(env, 1));
  napi_set_named_property(env, result, "status", number(env, 0));
  return result;
}

static napi_value start(napi_env env, napi_callback_info info) {
  load_samples();
  return number(env, 0);
}

static napi_value read_frame(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_typedarray_type type;
  size_t length;
  void *data;
  napi_get_typedarray_info(env, argv[1], &type, &length, &data, NULL, NULL);
  int16_t *pcm = data;
  for (size_t index = 0; index < length; index++)
    pcm[index] = next_sample();
  return number(env, 0);
}

static napi_value ok(napi_env env, napi_callback_info info) {
  return number(env, 0);
}

static napi_value register_module(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    { "get_available_devices", NULL, get_available_devices, NULL, NULL, NULL, napi_default, NULL },
    { "init", NULL, init, NULL, NULL, NULL, napi_default, NULL },
    { "start", NULL, start, NULL, NULL, NULL, napi_default, NULL },
    { "read", NULL, read_frame, NULL, NULL, NULL, napi_default, NULL },
    { "stop", NULL, ok, NULL, NULL, NULL, napi_default, NULL },
    { "delete", NULL, ok, NULL, NULL, NULL, napi_default, NULL },
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, register_module)
