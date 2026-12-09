/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./screenshot.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Segoe UI Variable"',
          '"Segoe UI"',
          '"Microsoft YaHei UI"',
          '"PingFang SC"',
          "system-ui",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
