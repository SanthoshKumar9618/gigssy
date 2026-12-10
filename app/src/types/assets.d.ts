// Metro turns `import x from "./a.png"` into an image source React Native understands.
declare module "*.png" {
  const source: import("react-native").ImageSourcePropType;
  export default source;
}
