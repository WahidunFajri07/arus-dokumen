import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
const apiPort=process.env.ARUS_E2E_API_PORT||'3101',webPort=process.env.ARUS_E2E_WEB_PORT||'5174';
export default defineConfig({
  testDir:'./tests/browser',timeout:90000,workers:1,retries:0,
  use:{baseURL:`http://127.0.0.1:${webPort}`,viewport:{width:1440,height:1000},headless:true,actionTimeout:15000,channel:existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe')?'msedge':undefined,trace:'retain-on-failure'},
  webServer:[
    {command:'node server/index.ts',url:`http://127.0.0.1:${apiPort}/api/health`,env:{ARUS_API_PORT:apiPort,ARUS_DATA_DIR:process.env.ARUS_E2E_DATA_DIR||'data/e2e'},reuseExistingServer:true,timeout:30000},
    {command:`node node_modules/vinext/dist/cli.js dev --port ${webPort} --hostname 127.0.0.1`,url:`http://127.0.0.1:${webPort}`,env:{ARUS_API_PORT:apiPort,VINEXT_NO_DEV_LOCK:'1',ARUS_VITE_CACHE_DIR:`node_modules/.vite-e2e-${webPort}`},reuseExistingServer:true,timeout:60000},
  ],
});
