package global.medicea.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class PreviewAccessLinkTest {
    /** A fixture preview address. No preview address is held in the app itself. */
    private final String root = "https://medicea-core-git-fixture-medmatchglobals-projects.vercel.app";

    @Test public void acceptsOnlyTheConfiguredPreviewAndNormalizesTheToken() {
        assertEquals(root + "/?_vercel_share=fixture-only", PreviewAccessLink.validated(root + "?_vercel_share=fixture-only", root));
        assertEquals(root + "/?_vercel_share=fixture%2Bonly", PreviewAccessLink.validated(root + "/?_vercel_share=fixture%2Bonly", root));
    }

    @Test public void rejectsOtherDestinationsAndCredentialForms() {
        for (String value : new String[]{null, "", root, root+"/?_vercel_share=", root+"/?_vercel_share=%0Asecret",
            root+"/?_vercel_share=x&redirect=https://example.com", root+"/?x-vercel-protection-bypass=fixture",
            root+"/membership?_vercel_share=fixture", root+"/?_vercel_share=fixture#fragment",
            root.replace("https:", "http:")+"/?_vercel_share=fixture",
            root+":443/?_vercel_share=fixture", root.replace("https://", "https://user@")+"/?_vercel_share=fixture",
            root+".evil.example/?_vercel_share=fixture", "javascript:alert(1)"}) {
            assertNull(PreviewAccessLink.validated(value, root));
        }
    }

    /** A build that opens the public site has no preview gate and accepts no sharing link at all. */
    @Test public void productionBuildsHaveNoGateAndAcceptNoLink() {
        assertFalse(PreviewAccessLink.isPreview(PreviewAccessLink.PRODUCTION));
        assertFalse(PreviewAccessLink.isPreview(null));
        assertFalse(PreviewAccessLink.isPreview(""));
        assertTrue(PreviewAccessLink.isPreview(root));
        assertNull(PreviewAccessLink.validated(root + "/?_vercel_share=fixture", PreviewAccessLink.PRODUCTION));
        assertNull(PreviewAccessLink.validated(PreviewAccessLink.PRODUCTION + "/?_vercel_share=fixture", PreviewAccessLink.PRODUCTION));
    }
}
