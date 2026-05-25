/// <reference types="vite/client" />

// CSS module declarations
declare module '*.module.css' {
  const classes: Record<string, string>;
  export default classes;
}
