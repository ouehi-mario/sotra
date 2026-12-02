import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// En développement, l'app (port 5173) envoie les appels /api et le temps réel au serveur (port 3001)
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
      '/socket.io': { target: 'http://localhost:3001', ws: true }
    }
  }
});
