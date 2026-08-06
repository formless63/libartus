/** Vite serves any file as a URL string with the `?url` suffix. */
declare module "*?url" {
  const url: string;
  export default url;
}
