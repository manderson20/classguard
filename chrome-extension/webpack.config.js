const path    = require('path');
const webpack = require('webpack');
const CopyPlugin = require('copy-webpack-plugin');
const HtmlPlugin = require('html-webpack-plugin');
require('dotenv').config({ path: '../.env' });

const BACKEND_URL   = process.env.BACKEND_URL   || 'https://classguard.example.org';
const GOOGLE_CLIENT = process.env.GOOGLE_CLIENT_ID || '';

// An empty oauth2.client_id is not "OAuth disabled" — Chrome's manifest
// parser rejects the whole package with "Invalid value for 'oauth2.client_id'"
// and the extension never appears anywhere (not chrome://extensions, not
// extensions-internals), with zero feedback to whoever force-installed it.
// Shipped broken this way for a full release before being caught by a real
// device install. Fail loudly instead, same pattern as EXTENSION_SIGNING_KEY.
if (!GOOGLE_CLIENT) {
  console.error(
    '\n' + '='.repeat(78) + '\n' +
    'GOOGLE_CLIENT_ID is not set — refusing to build.\n\n' +
    "The extension's manifest declares an oauth2 key (chrome.identity login),\n" +
    "and Chrome refuses to load ANY extension with an empty oauth2.client_id —\n" +
    'silently, with no error visible wherever it was force-installed from.\n\n' +
    'Create an OAuth client in Google Cloud Console: APIs & Services >\n' +
    'Credentials > Create Credentials > OAuth client ID > Application type:\n' +
    'Chrome Extension > Item ID: ihgnpfhfldlkkdhplcnojgoinbdpnbmd\n' +
    '(or whatever extension-id.txt currently reports). Then set\n' +
    'GOOGLE_CLIENT_ID=<that client id> in .env and rebuild.\n' +
    '='.repeat(78) + '\n'
  );
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Shared define plugin — injects config into all bundles at build time
// ---------------------------------------------------------------------------
const define = new webpack.DefinePlugin({
  __BACKEND_URL__:      JSON.stringify(BACKEND_URL),
  __GOOGLE_CLIENT_ID__: JSON.stringify(GOOGLE_CLIENT),
  'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'production'),
});

// The image check's model. The nsfwjs package holds it as text inside scripts,
// so it is unpacked here into the files TensorFlow.js loads.
const MODEL_DIR = path.resolve(__dirname, 'node_modules/nsfwjs/dist/models/mobilenet_v2_mid');
const WASM_DIR  = path.resolve(__dirname, 'node_modules/@tensorflow/tfjs-backend-wasm/dist');
const imageModel = [
  {
    from: path.join(MODEL_DIR, 'model.min.js'),
    to:   'image-model/model.json',
    transform: () => {
      const model = require(path.join(MODEL_DIR, 'model.min.js'));
      return JSON.stringify({ ...model, weightsManifest: [{ paths: ['weights.bin'], weights: model.weightsManifest.flatMap(g => g.weights) }] });
    },
    info: { minimized: true },
  },
  {
    from: path.join(MODEL_DIR, 'group1-shard1of2.min.js'),
    to:   'image-model/weights.bin',
    transform: () => Buffer.concat([1, 2].map(n => Buffer.from(require(path.join(MODEL_DIR, `group1-shard${n}of2.min.js`)), 'base64'))),
    info: { minimized: true },
  },
  { from: path.join(MODEL_DIR, '../../../LICENSE'), to: 'image-model/LICENSE-nsfwjs.txt', toType: 'file' },
  ...['tfjs-backend-wasm.wasm', 'tfjs-backend-wasm-simd.wasm'].map(f => ({ from: path.join(WASM_DIR, f), to: `image-model/${f}` })),
];

// ---------------------------------------------------------------------------
// Config 1: Service worker  (target: webworker — no DOM)
// ---------------------------------------------------------------------------
const swConfig = {
  name:   'service-worker',
  target: 'webworker',
  entry:  './src/background/service-worker.js',
  output: {
    path:     path.resolve(__dirname, 'dist'),
    filename: 'service-worker.bundle.js',
  },
  resolve: {
    fallback: {
      // socket.io-client pulls these in; stub them for the webworker target
      fs:   false,
      net:  false,
      tls:  false,
      path: false,
    },
  },
  module: {
    rules: [{
      test: /\.js$/,
      use:  'babel-loader',
      exclude: /node_modules/,
    }],
  },
  plugins: [define],
};

// ---------------------------------------------------------------------------
// Config 2: Pages + content script  (target: web — has DOM)
// ---------------------------------------------------------------------------
const webConfig = {
  name:   'web',
  target: 'web',
  entry: {
    popup:            './src/pages/popup.js',
    blocked:          './src/pages/blocked.js',
    'content-script': './src/content/content-script.js',
    'youtube-filter': './src/content/youtube-filter.js',
    'google-search':  './src/content/google-search.js',
    'image-check':    './src/content/image-check.js',
    'image-checker':  './src/pages/image-checker.js',
    'ai-chat':        './src/content/ai-chat.js',
  },
  output: {
    path:     path.resolve(__dirname, 'dist'),
    filename: '[name].bundle.js',
  },
  module: {
    rules: [
      {
        test: /\.js$/,
        use:  'babel-loader',
        exclude: /node_modules/,
      },
      {
        test: /\.css$/,
        use:  ['style-loader', 'css-loader'],
      },
    ],
  },
  plugins: [
    define,
    new HtmlPlugin({
      template: './src/pages/popup.html',
      filename: 'popup.html',
      chunks:   ['popup'],
      inject:   'body',
    }),
    new HtmlPlugin({
      template: './src/pages/blocked.html',
      filename: 'blocked.html',
      chunks:   ['blocked'],
      inject:   'body',
    }),
    new HtmlPlugin({
      template: './src/pages/image-checker.html',
      filename: 'image-checker.html',
      chunks:   ['image-checker'],
      inject:   'body',
    }),
    new CopyPlugin({
      patterns: [
        ...imageModel,
        { from: 'src/content/image-check.css', to: 'image-check.css' },
        // Transform manifest: inject build-time values
        {
          from: 'src/manifest.json',
          to:   'manifest.json',
          transform: (content) => {
            const manifest = JSON.parse(content.toString());
            manifest.version            = require('./package.json').version;
            manifest.oauth2.client_id   = GOOGLE_CLIENT;
            manifest.update_url         = `${BACKEND_URL}/downloads/update.xml`;
            return JSON.stringify(manifest, null, 2);
          },
        },
        // Managed storage schema — must ship at dist root so Chrome can reference it
        {
          from: 'src/managed_schema.json',
          to:   'managed_schema.json',
        },
        // Icons — place PNG files in src/icons/ before building
        {
          from:    'src/icons',
          to:      'icons',
          noErrorOnMissing: true,
        },
      ],
    }),
  ],
};

module.exports = [swConfig, webConfig];
