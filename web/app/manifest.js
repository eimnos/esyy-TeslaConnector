export default function manifest() {
  return {
    name: "ESYY Energy",
    short_name: "ESYY Energy",
    start_url: "/energy",
    scope: "/",
    display: "standalone",
    background_color: "#112b25",
    theme_color: "#112b25",
    icons: [
      { src: "/energy-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/energy-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }
    ]
  };
}
