# Slackwater

```text
                          .-----------.
          ________________\===========/________________
         /~^~^~/|*  .  *  .  *  .  *  .  *  .  *|\~^~^~\
        /* . */ |                               | \* . *\
       /~^~^~/  |               |\              |  \~^~^~\
      /* . */   |               | \             |   \* . *\
     /~^~^~/    |               |  \            |    \~^~^~\
    /* . */     |               |___\           |     \* . *\
   /~^~^~/      |            \_______/          |      \~^~^~\
  /* . */       |~^~^~^~^~^~^~^~^~^~^~^~^~^~^~^~|       \* . *\
 /#####/        |  ><>      ><>       <><       |        \#####\
                |~^~^~^~^~^~^~^~^~^~^~^~^~^~^~^~|
                |      S L A C K W A T E R      |
                |*  .  *  .  *  .  *  .  *  .  *|
                |       GO WHEN IT'S CALM       |
                |/\/\/\/\/\/\/\/\/\/\/\/\/\/\/\/|
                |###############################|
                 ===============================
```

**An agent that tells you when the water is calm. By [Web3Vero](https://web3vero.com), for [Fly.io Hack-mas 2026](https://fly.io/hackmas).**

[![Tests](../../actions/workflows/test.yml/badge.svg)](../../actions/workflows/test.yml) · [Live demo](https://slackwater-camic.sprites.app)

> [!NOTE]
> Slackwater is a planning aid, not a navigation, surf or safety forecast.

## What it is

Every morning Slackwater wakes up, reads public NOAA wind, rain and tide data, and picks the calmest upcoming daylight hours at Vero Beach, Florida. A second agent with no internet access redoes the math. If the two disagree, or the second one can't be reached, it recommends nothing.

**Who it's for:** anyone planning a paddle, a boat ride or a quiet hour by the water who wants to see why a time was picked.

## Who made it

**Web3Vero** is Mike Foley's technology practice in Vero Beach, Florida: fractional CTO work and private AI systems for founders. Slackwater is a small public example of how we like to build: show the inputs, check the answer twice, keep the keys out of reach.

Want an agent like this for your business? Visit [web3vero.com](https://web3vero.com).

## How it works

```mermaid
flowchart LR
  T[6:30 AM Eastern] --> A[Slackwater Sprite]
  N[(NOAA wind, rain, tides)] --> A
  A -->|pick and raw inputs| C[Checker Sprite, no internet]
  C -->|agrees| P[Recommend]
  C -->|disagrees or silent| X[Recommend nothing]
  P --> M[Pinecone: similar days]
  P --> V[Deepgram: spoken pick]
  P --> B[Box: logbook]
```

Every morning at 6:30 Eastern, a Fly automation wakes the main Sprite, which:

1. Reads the NOAA forecast and tide predictions, then picks the best hour in the next 24 and the next 48. Hours that are dark, stormy or windier than 20 mph are never picked.
2. Sends the raw inputs and each pick to `tide-checker`, a separate private Sprite. It rescores everything with the same rules, so it catches a tampered or mistaken pick but not a flaw in the formula.
3. If the checker agrees, asks Pinecone for similar saved windows, then saves the new one.
4. Has Deepgram read the 48-hour pick aloud in three voices. Visitors play saved clips, so page views cost nothing.
5. Adds the result to a hash-chained history, including runs that failed.

The main Sprite can only read two NOAA hosts. The checker has no internet access. Pinecone and Deepgram are reached through Fly's connectors, so their keys are never on a Sprite. Visitors can only read.

**Calendar:** the page offers the 48-hour pick as a calendar file for Google, Apple or Outlook. It is only offered when the checker agreed and the window isn't over.

**Which water:** the scores are for sheltered lagoon water. They don't cover the ocean, inlets, waves, gusts or marine warnings.

**Catch log:** the calendar event links back to the page, which asks how it went. It also includes a reminder, if your calendar app supports them. Entries stay in your own browser and are never sent to us. You can download them as a spreadsheet.

**Sonar view:** the next 24 hours drawn like a fishfinder, in the greens of GitHub's contribution graph. A taller, brighter echo is a better planning score. It charts the forecast and doesn't detect fish.

**Ocean waves:** a button plays soft surf and moves a waterline. It is off until you press it, and it drops under the voice while the pick is read.

**Logbook:** each 48-hour run saves its spoken forecast as a text file in Box. The connection can reach the whole Box account, so we use one made only for this. The code writes only to its `Slackwater` folder and refuses an account that holds anything else.

## Run it locally

Needs [Bun](https://bun.sh). From this folder:

```sh
bun test
bun index.ts                        # page on http://127.0.0.1:4180
```

To run the agent with its checker, in two terminals:

```sh
PORT=4181 bun checker.ts
CHECKER_URL=http://127.0.0.1:4181/check bun agent.ts
```

Outside a Sprite there are no connectors, so the partner steps report that they failed and the pick is still saved.

## Score

- Wind, 50%: `100 - mph × 5`, never below 0.
- Rain, 20%: `100 - chance of rain`.
- Tide, 30%: `100 - minutes to the nearest high or low tide × 100 / 60`, never below 0. Minutes are counted from the middle of the forecast hour, so a 9 PM window is measured from 9:30 PM.
- Missing data is never counted as zero. The score uses what is left, the page shows what is missing, and the checker refuses any pick with a gap.

## Data

- National Weather Service hourly forecast for 27.6386, -80.3973
- NOAA tide predictions, station 8722125

## Check it yourself

- **In your browser:** choose **Code > Codespaces** to open this repo with Bun ready and the page running.
- **The tests:** `bun test`, or see the Actions tab.

<details>
<summary><b>Check that a release really came from this repo</b></summary>

Each release is built and signed on GitHub. Download the archive, then run:

```sh
gh attestation verify slackwater.tar.gz --repo web3vero/slackwater
```

It fails if the file was changed or built anywhere else.
</details>

Found a wrong answer? Open an issue with the **got it wrong** form.

## License

[MIT](LICENSE), copyright Web3Vero.
