import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [cloudflare()],
	// Sign-in needs a fixed address: stop with an error if the port is taken, don't pick another.
	server: { port: 5173, strictPort: true },
});
