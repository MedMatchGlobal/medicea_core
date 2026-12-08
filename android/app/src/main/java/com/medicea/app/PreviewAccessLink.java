package global.medicea.app;

import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/**
 * Validates a manually supplied, revocable Vercel sharing link for the preview this build was
 * configured with. The address is never hardcoded here: it comes from the packaged Capacitor
 * configuration at runtime, so a preview that is retired cannot leave a dead address in the app.
 */
public final class PreviewAccessLink {
    /** The public site. A build pointing here is a normal build and has no preview gate. */
    public static final String PRODUCTION = "https://medicea.global";
    private PreviewAccessLink() {}

    /** True when this build was configured for somewhere other than the public site. */
    public static boolean isPreview(String serverUrl) {
        return serverUrl != null && !serverUrl.isEmpty() && !PRODUCTION.equals(serverUrl);
    }

    public static String validated(String input, String origin) {
        try {
            if (input == null || input.length() > 4096 || !isPreview(origin)) return null;
            URI uri = new URI(input.trim());
            URI base = new URI(origin);
            if (!"https".equals(base.getScheme()) || base.getHost() == null) return null;
            if (!"https".equals(uri.getScheme()) || !base.getHost().equals(uri.getHost()) ||
                uri.getPort() != -1 || uri.getRawUserInfo() != null || uri.getRawFragment() != null ||
                !("/".equals(uri.getRawPath()) || "".equals(uri.getRawPath()))) return null;
            String query = uri.getRawQuery();
            if (query == null || !query.startsWith("_vercel_share=") || query.contains("&")) return null;
            String token = URLDecoder.decode(query.substring("_vercel_share=".length()), StandardCharsets.UTF_8.name());
            if (token.isEmpty() || token.length() > 2048 || token.chars().anyMatch(c -> c <= 32 || c == 127)) return null;
            return "https://" + base.getHost() + "/?_vercel_share=" + URLEncoder.encode(token, StandardCharsets.UTF_8.name());
        } catch (Exception ignored) { return null; }
    }
}
