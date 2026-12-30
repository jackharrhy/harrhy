// Ephemeral WebTransport identity for a private room. Files are created
// inside the authority's private invite directory by the Odin owner.
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/x509v3.h>

static int fingerprint(X509 *cert, unsigned char *digest)
{
    unsigned int len = 0;
    return cert && X509_digest(cert, EVP_sha256(), digest, &len) && len == 32;
}

int fb_quic_certificate(const char *path, unsigned char *digest)
{
    BIO *in = BIO_new_file(path, "rb");
    X509 *cert = in ? PEM_read_bio_X509(in, NULL, NULL, NULL) : NULL;
    int ok = fingerprint(cert, digest);
    X509_free(cert);
    BIO_free(in);
    return ok;
}

int fb_quic_identity(const char *certificate, const char *private_key, unsigned char *digest)
{
    int ok = 0;
    EVP_PKEY *key = EVP_PKEY_Q_keygen(NULL, NULL, "EC", "prime256v1");
    X509 *cert = X509_new();
    X509_EXTENSION *san = X509V3_EXT_conf_nid(NULL, NULL, NID_subject_alt_name,
                                             "DNS:localhost,IP:127.0.0.1");
    X509_NAME *subject = X509_NAME_new();
    BIO *pub = NULL, *secret = NULL;
    if (!key || !cert || !san) goto done;
    if (!subject || !X509_set_version(cert, 2) ||
        !ASN1_INTEGER_set(X509_get_serialNumber(cert), 1) ||
        !X509_gmtime_adj(X509_getm_notBefore(cert), -60) ||
        !X509_gmtime_adj(X509_getm_notAfter(cert), 86400) ||
        !X509_NAME_add_entry_by_txt(subject, "CN", MBSTRING_ASC,
                                    (const unsigned char *)"localhost", -1, -1, 0) ||
        !X509_set_subject_name(cert, subject) || !X509_set_issuer_name(cert, subject) || !X509_set_pubkey(cert, key) ||
        !X509_add_ext(cert, san, -1) || X509_sign(cert, key, EVP_sha256()) <= 0 ||
        !fingerprint(cert, digest)) goto done;
    pub = BIO_new_file(certificate, "wb");
    secret = BIO_new_file(private_key, "wb");
    ok = pub && secret && PEM_write_bio_X509(pub, cert) &&
         PEM_write_bio_PrivateKey(secret, key, NULL, NULL, 0, NULL, NULL) &&
         BIO_flush(pub) == 1 && BIO_flush(secret) == 1;
done:
    BIO_free(pub);
    BIO_free(secret);
    X509_NAME_free(subject);
    X509_EXTENSION_free(san);
    X509_free(cert);
    EVP_PKEY_free(key);
    return ok;
}
