/*
 * A cipher provider over aws-lc's libcrypto. It follows the cipher's own
 * OpenSSL reference provider call for call, except for the HMAC: that one uses
 * OpenSSL 3's EVP_MAC, which aws-lc does not have, so this takes HMAC_CTX.
 * Built with SQLCIPHER_CRYPTO_CUSTOM=study_provider_setup.
 */
#include <openssl/base.h>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/nid.h>
#include <openssl/obj.h>
#include <openssl/rand.h>

#define STUDY_OK 0
#define STUDY_ERROR 1

/* The cipher's argument values, from its sqlcipher.h. */
#define STUDY_HMAC_SHA1 0
#define STUDY_HMAC_SHA256 1
#define STUDY_HMAC_SHA512 2

/* The cipher's sqlcipher_provider as of 4.19.0; the field order is its ABI. */
typedef struct study_provider study_provider;
struct study_provider {
  int (*init)(void);
  void (*shutdown)(void);
  const char *(*get_provider_name)(void *ctx);
  int (*add_random)(void *ctx, const void *buffer, int length);
  int (*random)(void *ctx, void *buffer, int length);
  int (*hmac)(void *ctx, int algorithm, const unsigned char *hmac_key, int key_sz,
              const unsigned char *in, int in_sz, const unsigned char *in2, int in2_sz,
              unsigned char *out);
  int (*kdf)(void *ctx, int algorithm, const unsigned char *pass, int pass_sz,
             const unsigned char *salt, int salt_sz, int workfactor, int key_sz,
             unsigned char *key);
  int (*cipher)(void *ctx, int mode, const unsigned char *key, int key_sz,
                const unsigned char *iv, const unsigned char *in, int in_sz,
                unsigned char *out);
  const char *(*get_cipher)(void *ctx);
  int (*get_key_sz)(void *ctx);
  int (*get_iv_sz)(void *ctx);
  int (*get_block_sz)(void *ctx);
  int (*get_hmac_sz)(void *ctx, int algorithm);
  int (*ctx_init)(void **ctx);
  int (*ctx_free)(void **ctx);
  int (*fips_status)(void *ctx);
  const char *(*get_provider_version)(void *ctx);
  study_provider *next;
};

static const EVP_MD *digest_for(int algorithm) {
  switch (algorithm) {
    case STUDY_HMAC_SHA1: return EVP_sha1();
    case STUDY_HMAC_SHA256: return EVP_sha256();
    case STUDY_HMAC_SHA512: return EVP_sha512();
    default: return NULL;
  }
}

static const char *awslc_name(void *ctx) { return "aws-lc"; }

static const char *awslc_version(void *ctx) { return OpenSSL_version(OPENSSL_VERSION); }

/* aws-lc seeds itself from the system; extra entropy is not mixed in. */
static int awslc_add_random(void *ctx, const void *buffer, int length) { return STUDY_OK; }

static int awslc_random(void *ctx, void *buffer, int length) {
  return RAND_bytes((uint8_t *)buffer, (size_t)length) == 1 ? STUDY_OK : STUDY_ERROR;
}

static int awslc_hmac(void *ctx, int algorithm, const unsigned char *hmac_key, int key_sz,
                      const unsigned char *in, int in_sz, const unsigned char *in2,
                      int in2_sz, unsigned char *out) {
  const EVP_MD *md = digest_for(algorithm);
  unsigned int outlen = 0;
  int ok = 0;
  /* On the stack, so a page costs no allocation; nothing outlives the call. */
  HMAC_CTX hctx;
  if (in == NULL || md == NULL) return STUDY_ERROR;
  HMAC_CTX_init(&hctx);
  ok = HMAC_Init_ex(&hctx, hmac_key, (size_t)key_sz, md, NULL)
       && HMAC_Update(&hctx, in, (size_t)in_sz)
       && (in2 == NULL || HMAC_Update(&hctx, in2, (size_t)in2_sz))
       && HMAC_Final(&hctx, out, &outlen);
  HMAC_CTX_cleanup(&hctx);
  return ok ? STUDY_OK : STUDY_ERROR;
}

static int awslc_kdf(void *ctx, int algorithm, const unsigned char *pass, int pass_sz,
                     const unsigned char *salt, int salt_sz, int workfactor, int key_sz,
                     unsigned char *key) {
  const EVP_MD *md = digest_for(algorithm);
  if (md == NULL) return STUDY_ERROR;
  return PKCS5_PBKDF2_HMAC((const char *)pass, (size_t)pass_sz, salt, (size_t)salt_sz,
                           (unsigned)workfactor, md, (size_t)key_sz, key)
             ? STUDY_OK
             : STUDY_ERROR;
}

static int awslc_cipher(void *ctx, int mode, const unsigned char *key, int key_sz,
                        const unsigned char *iv, const unsigned char *in, int in_sz,
                        unsigned char *out) {
  int tmp = 0, total = 0, ok = 0;
  EVP_CIPHER_CTX ectx;
  EVP_CIPHER_CTX_init(&ectx);
  ok = EVP_CipherInit_ex(&ectx, EVP_aes_256_cbc(), NULL, key, iv, mode)
       && EVP_CIPHER_CTX_set_padding(&ectx, 0)
       && EVP_CipherUpdate(&ectx, out, &tmp, in, in_sz);
  if (ok) {
    total = tmp;
    ok = EVP_CipherFinal_ex(&ectx, out + tmp, &tmp);
    total += tmp;
  }
  EVP_CIPHER_CTX_cleanup(&ectx);
  return ok && total == in_sz ? STUDY_OK : STUDY_ERROR;
}

static const char *awslc_get_cipher(void *ctx) {
  return OBJ_nid2sn(EVP_CIPHER_nid(EVP_aes_256_cbc()));
}

static int awslc_get_key_sz(void *ctx) { return (int)EVP_CIPHER_key_length(EVP_aes_256_cbc()); }

static int awslc_get_iv_sz(void *ctx) { return (int)EVP_CIPHER_iv_length(EVP_aes_256_cbc()); }

static int awslc_get_block_sz(void *ctx) {
  return (int)EVP_CIPHER_block_size(EVP_aes_256_cbc());
}

static int awslc_get_hmac_sz(void *ctx, int algorithm) {
  const EVP_MD *md = digest_for(algorithm);
  return md == NULL ? 0 : (int)EVP_MD_size(md);
}

static int awslc_ctx_init(void **ctx) { return STUDY_OK; }

static int awslc_ctx_free(void **ctx) { return STUDY_OK; }

static int awslc_fips_status(void *ctx) { return 0; }

int study_provider_setup(study_provider *p) {
  p->init = NULL;
  p->shutdown = NULL;
  p->get_provider_name = awslc_name;
  p->add_random = awslc_add_random;
  p->random = awslc_random;
  p->hmac = awslc_hmac;
  p->kdf = awslc_kdf;
  p->cipher = awslc_cipher;
  p->get_cipher = awslc_get_cipher;
  p->get_key_sz = awslc_get_key_sz;
  p->get_iv_sz = awslc_get_iv_sz;
  p->get_block_sz = awslc_get_block_sz;
  p->get_hmac_sz = awslc_get_hmac_sz;
  p->ctx_init = awslc_ctx_init;
  p->ctx_free = awslc_ctx_free;
  p->fips_status = awslc_fips_status;
  p->get_provider_version = awslc_version;
  p->next = NULL;
  return STUDY_OK;
}
