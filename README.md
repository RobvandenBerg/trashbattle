# Trash Battle

An online multiplayer game that was in development many years ago, but never got to the point of release. Try the game on http://trashbattle.com.
Full code published now.

## Static multiplayer hosting

Deploy `public/` as the static-site root and open the game at `/client/game.html`.
No application server is required. Real WebRTC multiplayer must be served over HTTPS (localhost
is suitable for local development). Production loads Easy Multiplayer v0.4 from
`https://libs.letsinspire.com/easy_multiplayer/releases/0.4/EasyMultiplayer.js`.

**Legacy server requirements:**
PHP
MySQL
Node.js with socket.io

Create a MySQL database, use trashbattle.sql to import the schema, and then edit database_info.json: replace \*database user here* and \*password here\* with the MySQL database user and password that you have set up.

*Legacy note:* The retired Socket.IO stack only worked over HTTP. This does not apply to the
static Easy Multiplayer build above.
