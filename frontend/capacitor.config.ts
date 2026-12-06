import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pdfnexus.app',
  appName: 'PDF NEXUS',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
