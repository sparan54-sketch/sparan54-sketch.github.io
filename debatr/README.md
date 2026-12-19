# DEBATR

The ranked debate game. One seat posts a claim with an opening speech. Whoever answers takes the other podium, and they go three rounds at 24 hours a turn, so nobody has to be online together. Then the room votes on who argued it better. Rank moves on the vote margin, times the weight locked at post.

This folder is the whole game:

| Path | What it is |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The page. Plain files, no build step. |
| `config.js` | The two public values that point the page at its database. |
| `sql/01_schema.sql` | Tables and **the one settings block**. |
| `sql/02_functions.sql` | Every rule: clocks, votes, rank, filters, reports, admin. |
| `sql/03_blocked.sql` | The word filter. |
| `sql/04_claims.sql` | The question bank: 1,192 claims across 20 topics. |
| `sql/05_async.sql` | Turn-based play: opening speech at post, 24 hours a turn. |

## How it is put together

The page is static and holds no rules. It can only call the `debatr_*` functions in the database (Supabase, Postgres). The tables sit in a private schema the public API cannot read or write, so a vote count, a clock or a rank cannot be changed from a browser.

A visitor gets an anonymous device token the first time they vote or sit down. No email, no password. One vote per device per bout and one seat per device both hang on that token, so clearing the browser's data gives up the seat.

## Set up the database (once)

1. Create a Supabase project (the free plan is enough).
2. In **Authentication → Sign In / Providers**, turn on **Allow anonymous sign-ins**.
3. In the **SQL editor**, run the five files in `sql/` in order.
4. Set the house passphrase, 12 characters or more. Only a salted hash is stored:
   ```sql
   select debatr.set_admin_passphrase('your passphrase here');
   ```
5. Put the project URL and the **publishable (anon) key** in `config.js`. Both are public by design. Never put the service-role key or the database password in this repo.

## Change a number

Every number lives in one row. For example, to close a bout at 21 votes and give six minutes a turn:

```sql
update debatr.settings set votes_to_close = 21, turn_seconds = 360;
```

The game and the Rules page follow at once. Settings: `votes_to_close`, `vote_window_hours`, `rounds`, `turn_seconds`, `turn_max_chars`, `claim_max_chars`, `start_rank`, `rank_k`, `weights` (win and loss multiplier per side), `mystery_walk_penalty`, `crowd_points`, `win_rate_min_bouts`, `reports_to_hide`, `open_bout_days`, `unstarted_hours`, `max_open_bouts`, `presence_seconds`, `daily_per_topic`, `nick_min`, `nick_max`, `post_cooldown_seconds`.

## Run the house

Open `#/admin` on the page (linked as "House door" at the bottom of Rules) and enter the passphrase. From there: restore or remove a hidden speech, restore or void a bout, remove a seat. Voiding a closed bout puts back the rank and record it moved.

To add questions, insert rows into `debatr.claims`. To block or allow a word, add or delete a row in `debatr.blocked`.

## Known limits

- No house bots yet. Every podium is a person.
- "One per device" means one per browser token. Someone who clears their browser can get a new token; Supabase limits new anonymous tokens per network address per hour, and its CAPTCHA setting tightens that further if it is ever needed.
- The page checks for changes every few seconds instead of holding a live connection.
- There are no notifications. Players come back to the page to see whether it is their turn; the floor shows a "Your turn" notice with the time left.

## Credits

- Database and anonymous sign-in: [Supabase](https://github.com/supabase/supabase), client library [supabase-js](https://github.com/supabase/supabase-js) (MIT).
- The slur list in `sql/03_blocked.sql` is a curated subset of [LDNOOBW](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words) (CC BY 4.0).
- Rules were tested on [PGlite](https://github.com/electric-sql/pglite), and the page in a phone-size Chrome with [Playwright](https://github.com/microsoft/playwright).
