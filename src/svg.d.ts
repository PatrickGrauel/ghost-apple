/** The build inlines .svg files as text. */
declare module "*.svg" {
  const source: string;
  export default source;
}
