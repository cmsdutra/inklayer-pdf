import {
  rename,
  lstat,
  mkdir,
  realpath,
  readFile,
  writeFile,
} from "node:fs/promises";
import { resolve, join } from "node:path";
import { fixture } from "./fixture.mjs";

// O cofre de testes vem de INKLAYER_VAULT, definido no ambiente ou em um
// arquivo `.env` local, fora do Git. Não há valor padrão, para evitar instalar
// por engano no cofre principal. O cofre já precisa ter `.obsidian/plugins`.
const vault = process.env.INKLAYER_VAULT;
if (!vault)
  throw Error(
    "Defina INKLAYER_VAULT com o caminho do cofre de testes, por exemplo no arquivo .env.",
  );
const root = resolve(vault);
const plugins = join(root, ".obsidian/plugins");
if ((await realpath(plugins).catch(() => "")) !== plugins)
  throw Error("Verifique o caminho do cofre de testes: " + root);
const dest = join(plugins, "inklayer-pdf");
const samples = join(root, "InkLayer");
for (const dir of [dest, samples]) {
  await mkdir(dir, { recursive: true });
  if ((await realpath(dir)) !== dir)
    throw Error("Destino redirecionado: " + dir);
}
const pdf = join(samples, "Exemplo.pdf");
const data = fixture();
// Reinstalações mantêm o documento e as anotações já existentes.
try {
  await writeFile(pdf, data, { flag: "wx" });
} catch (error) {
  if (error.code !== "EEXIST" || !(await readFile(pdf)).equals(data))
    throw error;
}
for (const file of ["main.js", "styles.css", "manifest.json"]) {
  const path = join(dest, file);
  const existing = await lstat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing && !existing.isFile()) throw Error("Destino inválido: " + path);
  // A troca por renomeação evita expor um bundle parcialmente escrito.
  const temp = path + ".tmp";
  await writeFile(temp, await readFile(join("dist", file)), { flag: "wx" });
  await rename(temp, path);
}
console.log("Instalado em", dest);
