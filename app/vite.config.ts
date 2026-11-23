import vinext from 'vinext';
import { defineConfig } from 'vite';
export default defineConfig({
  cacheDir:process.env.ARUS_VITE_CACHE_DIR,
  plugins:[vinext()],
  server:{host:'127.0.0.1',port:5173,strictPort:true,proxy:{'/api':{target:`http://127.0.0.1:${process.env.ARUS_API_PORT||3001}`,changeOrigin:false}}},
});
