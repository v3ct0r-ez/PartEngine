import pkg from '../package.json';

/**
 * Version shown when nothing better is available (web/self-hosted). The desktop
 * app overrides it with the real version from Electron (app.getVersion()).
 */
export const APP_VERSION: string = pkg.version;
