import type { NextConfig } from 'next';
const config: NextConfig = { devIndicators: false, serverExternalPackages: ['edge-tts.js','ws'], typescript: { tsconfigPath: process.env.BUILD_CHECK ? 'tsconfig.build.json' : 'tsconfig.json' }, distDir: process.env.BUILD_CHECK ? '.next-build' : '.next' };
export default config;
