import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import java.io.File;
import java.io.FileInputStream;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Collections;
import java.util.Locale;

/** Local development signer and key-free verification using Google's apksig. */
public final class SignTool {
    private static final String ALIAS = "super-slime";

    public static void main(String[] args) throws Exception {
        if ("sign".equals(args[0])) {
            File input = new File(args[1]);
            File output = new File(args[2]);
            char[] password = System.getenv("SUPERSLIME_LOCAL_KEYPASS").toCharArray();
            KeyStore store = KeyStore.getInstance("PKCS12");
            try (FileInputStream contents = new FileInputStream(args[3])) {
                store.load(contents, password);
            }
            X509Certificate certificate = (X509Certificate) store.getCertificate(ALIAS);
            PrivateKey privateKey = (PrivateKey) store.getKey(ALIAS, password);
            Arrays.fill(password, '\0');
            ApkSigner.SignerConfig config = new ApkSigner.SignerConfig.Builder(
                    "SLIME", privateKey, Collections.singletonList(certificate)).build();
            new ApkSigner.Builder(Collections.singletonList(config))
                    .setInputApk(input).setOutputApk(output)
                    .setMinSdkVersion(26).setV1SigningEnabled(true)
                    .setV2SigningEnabled(true).setV3SigningEnabled(true)
                    .setV4SigningEnabled(false).setAlignmentPreserved(true)
                    .setCreatedBy("super-slime Android local build").build().sign();
            verify(output, certificate);
        } else if ("verify".equals(args[0])) {
            verify(new File(args[1]), null);
        } else throw new IllegalArgumentException("sign or verify");
    }

    private static void verify(File apk, X509Certificate expected) throws Exception {
        ApkVerifier.Result result = new ApkVerifier.Builder(apk)
                .setMinCheckedPlatformVersion(21).setMaxCheckedPlatformVersion(35)
                .build().verify();
        if (!result.isVerified() || !result.isVerifiedUsingV1Scheme() || !result.isVerifiedUsingV2Scheme()
                || !result.isVerifiedUsingV3Scheme() || result.getSignerCertificates().size() != 1)
            throw new IllegalStateException("APK signature verification failed " + result.getAllErrors());
        X509Certificate signer = result.getSignerCertificates().get(0);
        if (expected != null && !signer.equals(expected)) throw new IllegalStateException("Unexpected signer");
        signer.checkValidity();
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(signer.getEncoded());
        StringBuilder hex = new StringBuilder();
        for (byte part : digest) hex.append(String.format(Locale.US, "%02x", part & 255));
        System.out.println("APK_CERTIFICATE_SHA256=" + hex);
        System.out.println("APK_VERIFIED_V1_V2_V3");
    }
}
