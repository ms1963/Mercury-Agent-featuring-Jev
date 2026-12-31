# Konten & Tokens

Mercury hat benutzerbezogene Konten mit Rollen sowie API-Tokens für programmatischen und
MCP-Zugriff.

## Benutzer & Rollen

- Der **erste** registrierte Benutzer wird **Admin**. Weitere Selbstregistrierung lässt sich mit
  `auth.allowRegistration: false` deaktivieren (Admins können weiterhin Benutzer anlegen).
- Rollen: **admin** (voller Zugriff, inklusive der reinen Admin-Panels) und **user**
  (Arbeitsbereich-Funktionen). Der Zugriff auf jedes Web-Panel ist rollenabhängig; nur-Admin-Routen
  sind für normale Benutzer ausgeblendet.
- CLI (Admin): `mercury user list | add <Name> | passwd <Name> | role <Name> admin|user | delete <Name>`.
- Web-UI → **Account**, um das eigene Passwort zu ändern; Web-UI → **Users** (Admin), um alle
  Benutzer zu verwalten.

## API-Tokens

- `mercury token create <Name> --scopes chat,mcp` gibt ein Bearer-Token **einmalig** aus — sicher
  aufbewahren.
- **Scopes** begrenzen, was ein Token darf `chat`, `agent`, `workflow`, `memory`, `skills`,
  `tools`, `schedule`, `mcp`, `admin`, `read` oder `*` für alles. Ein Token hat nie mehr Rechte als seine Scopes
  und nie mehr als die Rolle seines Besitzers.
- Tokens werden unter Web-UI → **Account & Tokens** aufgelistet, erstellt und widerrufen; ein
  geleaktes Token dort sofort widerrufen.

## Tipps

- Verwende pro Integration ein eng gefasstes Token (eines für einen MCP-Client, eines für ein
  Skript), damit du eines widerrufen kannst, ohne die anderen zu stören.
- Passwörter werden gehasht gespeichert; ein verlorenes Admin-Passwort lässt sich über die CLI auf
  dem Host zurücksetzen.
