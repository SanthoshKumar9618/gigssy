import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: [".expo", "dist", "node_modules"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      // Bundle size: these package roots pull in every icon / every font weight.
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "lucide-react-native",
              message: "Import icons from src/ui/icons (one file per icon).",
            },
          ],
          patterns: [
            {
              regex: "^@expo-google-fonts/[^/]+$",
              message: "Import one weight, e.g. @expo-google-fonts/inter/400Regular.",
            },
          ],
        },
      ],
    },
  }
);
