const fs = require("fs");
const path = require("path");
const app = require("../app");

const publicDir = path.join(process.cwd(), "public");
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(path.join(publicDir, "index.html"), app.renderHomepageHtml(), "utf8");
console.log("Generated public/index.html successfully.");
