# Bench

`npm run bench` on a temporary Pi: 20 channels, 2,000 threads (all in one channel), one thread of 2,000 entries, 5,000
inbox items. Machine: a cloud VM, 2 ARM64 cores, 7 GB, Linux, Node v26.15.1, headless Chromium. Medians; three values are at 1k /
10k / 100k messages, one value is at 100k. Before: 0.5.1. After: 0.6.0.

| What | Before | After |
| --- | --- | --- |
| open a channel, ms | 26.1 / 9.2 / 10.6 | 12 / 10 / 10.1 |
| load older, ms | 10.7 / 9.3 / 10.4 | 10.2 / 10 / 10.7 |
| post, ms | 10.6 / 10.9 / 11.9 | 11.9 / 11 / 11.7 |
| search common word, ms | 17.5 / 21.7 / 27.3 | 18.3 / 23 / 23.7 |
| search rare word, ms | 17.1 / 41.1 / 123.3 | 21.2 / 42.2 / 278 |
| search no match, ms | 16.7 / 38.9 / 115.5 | 17.7 / 40.6 / 283.7 |
| search from: and date, ms | 17.2 / 19.1 / 21.5 | 18.2 / 19.6 / 20.9 |
| thread summary refresh (long thread), ms | 45 | 25.7 |
| gate check, ms | 1.3 | 1.3 |
| resync after a grant change, s | 8.1 | 8.5 |
| page: channel shows, ms | 8867.2 | 5920.4 |
| page: load 2,000 messages, s | 23.2 | 7 |
| page: messages held | 2000 | 2000 |
| page: message rows in the DOM | 2000 | 200 |
| page: DOM elements | 12255 | 1450 |
| page: JS heap, MB | 55.9 | 48.6 |

Targets at 100k (open and post under 200 ms, search first page under 500 ms, gate check under 50 ms) are met on the
server before and after, so there is no new index, search table or migration. Search went up after because a page now
reads 5,000 messages a channel instead of 2,000, which covers all 100k.

The browser is slower than the server: the first channel after opening the app takes seconds with 2,000 sessions in the
Pi. A separate run at 1k: first channel (no threads) 6,551 ms, another warm channel 75 ms, the channel holding all
2,000 threads 2,508 ms. The cause of the last two large figures was not diagnosed.

## 0.6.1

The slow first channel was the Work tab: it held a live object for every thread its channel ever had. It now follows
running threads and the newest 60 recent ones. With 1,000 messages and 2,000 threads (`LONG=20`): first channel 973 ms
(was 6,551), the channel holding all 2,000 threads 143 ms (was 2,508).

## 0.9.0

Same machine, at 100k messages. Unchanged within noise: open 10 ms, older 10 ms, post 12 ms, search 25 / 279 / 276 /
23 ms, thread summary 27 ms. Worse: gate check 1.7 ms (1.3; it now judges every call), resync after a grant change 9.7 s
(8.5), and the page's DOM after loading 2,000 messages has 4,259 elements (1,450 in 0.6.0; rows now carry actions and
pictures; still 200 message rows). JS heap 41 MB (49).

`bench/soak.ts`: 480 posts, 60 to 120 threads and 300 page moves in one server and page, a working day sped up (not
eight hours of clock). The page's heap, DOM and listeners stop growing once 60 threads are followed (about 33 MB). With
no threads the server is flat; each thread adds about 0.25 MB to the test process, which also holds Pi Roam's session.
