// Adresse du serveur. Sur ton PC, il donne aussi les pages. En ligne, les pages sont sur Amplify et le serveur sur Lightsail.
// Si l'adresse change, la changer aussi dans la ligne Content-Security-Policy de index.html.
export const SERVEUR = ["localhost", "127.0.0.1"].includes(location.hostname) ? "" : "https://riskact-api.accessimai.com/";
