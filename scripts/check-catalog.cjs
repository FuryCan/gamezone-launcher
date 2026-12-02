const fs = require("node:fs");
const path = require("node:path");

const filePath = path.join(__dirname, "..", "games.json");
const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
const games = Array.isArray(parsed) ? parsed : parsed?.games;

if (!Array.isArray(games)) throw new Error("games.json bir games dizisi içermeli.");

const ids = new Set();
for (const [index, game] of games.entries()) {
  const label = "games[" + index + "]";
  for (const field of ["id", "title", "category", "description", "version"]) {
    if (typeof game?.[field] !== "string" || !game[field].trim()) {
      throw new Error(label + "." + field + " boş olmayan bir metin olmalı.");
    }
  }

  if (ids.has(game.id)) throw new Error("Tekrarlanan oyun kimliği: " + game.id);
  ids.add(game.id);

  for (const field of ["cover", "downloadUrl"]) {
    if (!game[field]) continue;
    let parsedUrl;
    try {
      parsedUrl = new URL(game[field]);
    } catch {
      throw new Error(label + "." + field + " geçerli bir URL olmalı.");
    }
    if (parsedUrl.protocol !== "https:") {
      throw new Error(label + "." + field + " HTTPS kullanmalı.");
    }
  }
}

console.log("Katalog kontrolü başarılı: " + games.length + " oyun kaydı.");
