import { describe, expect, it } from "vitest";
import { extractPageMetadata } from "@/lib/unfurl/html-meta";

describe("HTML metadata extraction (src/lib/unfurl/html-meta)", () => {
  it("extracts OpenGraph title, description, image, and site_name regardless of attribute order", () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Fallback Title</title>
          <meta content="Smart India Hackathon &amp; Innovation 2026" property="og:title" />
          <meta property='og:description' content="Build &quot;high-impact&quot; tools in 36 hours." />
          <meta property="og:image" content="/assets/banner.png" />
          <meta property="og:site_name" content="Unstop" />
        </head>
        <body><h1>Ignored</h1></body>
      </html>
    `;

    const meta = extractPageMetadata(html, "https://unstop.com/hackathons/sih-2026");
    expect(meta).toEqual({
      title: "Smart India Hackathon & Innovation 2026",
      description: 'Build "high-impact" tools in 36 hours.',
      image: "https://unstop.com/assets/banner.png",
      siteName: "Unstop",
    });
  });

  it("falls back to Twitter cards and standard <title> / <meta name=description>", () => {
    const html = `
      <html>
        <head>
          <title>ETHIndia &#8212; Devfolio</title>
          <meta name="description" content="Asia&#39;s largest Ethereum hackathon." />
          <meta name="twitter:image" content="https://cdn.devfolio.co/ethindia.jpg" />
        </head>
      </html>
    `;

    const meta = extractPageMetadata(html, "https://devfolio.co/ethindia");
    expect(meta.title).toBe("ETHIndia — Devfolio");
    expect(meta.description).toBe("Asia's largest Ethereum hackathon.");
    expect(meta.image).toBe("https://cdn.devfolio.co/ethindia.jpg");
    expect(meta.siteName).toBeNull();
  });

  it("drops unsafe image schemes like javascript: or data:", () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Test Hack" />
          <meta property="og:image" content="javascript:alert(1)" />
        </head>
      </html>
    `;
    const meta = extractPageMetadata(html, "https://example.com/hack");
    expect(meta.title).toBe("Test Hack");
    expect(meta.image).toBeNull();
  });
});
