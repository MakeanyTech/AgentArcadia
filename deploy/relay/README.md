# Host a relay

The relay is where the towns of your machines meet (see [docs/sync.md](../../docs/sync.md)). Host it on Render, which is the least work, or on a server of your own.

## On Render

[render.yaml](../../render.yaml) in this repository has the settings.

1. In the [Render dashboard](https://dashboard.render.com), choose **New**, then **Blueprint**, and connect this repository, or a fork of it.
2. Choose the branch. Until sync is released, that is `claude/elegant-hopper-n13s83`.
3. Apply it. When it is live, its address is at the top of the service's page, such as `https://agent-arcadia-relay.onrender.com`. Opening it shows `{"service":"agent-arcadia-relay"}`.

The free plan sleeps after 15 minutes in which no town was running, and then forgets everything. The next machine that has your town brings it back. If that is not the first one to start, the first shows an empty island until then. To keep it awake, follow the comments in `render.yaml`: the paid plan with a disk.

It does not deploy by itself. To update it, choose **Manual Deploy** on the service's page.

## On your own server

It needs a small Linux server that is always on, with 1 GB of memory, and a name on the internet, such as `relay.example.com`.

1. Get a server with Ubuntu or Debian from any provider. Let ports 80 and 443 through its firewall.
2. Where you manage your domain, add an `A` record for `relay` with the server's IPv4 address.
3. Log in to the server and install Docker:

   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   ```

4. Get the code:

   ```bash
   git clone https://github.com/MakeanyTech/AgentArcadia.git && cd AgentArcadia/deploy/relay
   ```

   Until sync is released, add `-b claude/elegant-hopper-n13s83` after `clone`.
5. Say which name it has. Use your own:

   ```bash
   echo "RELAY_DOMAIN=relay.example.com" > .env
   ```

6. Start it. It gets its certificate by itself, and starts again after a restart of the server:

   ```bash
   sudo docker compose up -d --build
   ```

Check it from your own computer. It answers `{"service":"agent-arcadia-relay"}`:

```bash
curl https://relay.example.com/
```

## Limits

Anyone who knows the address can keep a town there, so a relay has limits. On Render they are in `render.yaml`. On your own server, change them in `.env`, then run `sudo docker compose up -d` again.

| | Unless you say otherwise |
|---|---|
| `MAX_TOWNS` | 5 towns. One is all of your machines together. |
| `TOWN_MB` | 32 MB for a town, about 100,000 events |
| `TOTAL_MB` | 1024 MB for all |

One address can also start 20 towns an hour and ask 3000 times a minute.

Share your own town first: when all places are taken, no new town gets in.

## Look after your own server

- **Update:** `git pull`, then `sudo docker compose up -d --build`. Towns wait and send later.
- **See what is wrong:** `sudo docker compose logs`
- **Backups are not needed.** Every machine has the whole town, and gives it to a relay that starts empty. Do not put back an old copy of the data.
- **What it knows:** encrypted entries, how many, how big and when. It keeps no log of addresses.
