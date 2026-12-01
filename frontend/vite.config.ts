import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import {fileURLToPath,URL} from 'node:url';

const backendUrl=process.env.NORTH_START_BACKEND_URL??'http://127.0.0.1:3000';

export default defineConfig({base:'/v1/app/',plugins:[react(),tailwind()],resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}},server:{host:'127.0.0.1',strictPort:true,proxy:{'/v1':{target:backendUrl,changeOrigin:false,secure:false,bypass:(req)=>req.url?.startsWith('/v1/app/')?req.url:undefined}}},build:{sourcemap:false}});
