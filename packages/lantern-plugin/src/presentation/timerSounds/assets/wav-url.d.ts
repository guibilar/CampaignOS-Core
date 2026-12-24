// Vite resolves `?url` to the emitted asset's URL. Declared here for the
// same reason ../../themes/assets/css-raw.d.ts declares `*.css?raw`: tsc knows
// nothing about the bundler's query suffixes.
declare module "*.wav?url" {
  const url: string;
  export default url;
}
