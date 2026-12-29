# Harry's creations

Small tools I make for learning languages.

- `/` home page
- `/radicals/` 214 bộ thủ, the Chinese radicals trainer
- `/chinese-numbers/` 中文数字, Chinese numbers 0 to 10000
- `/vanmau/` Vận mẫu, 15 slides: the Chinese finals and the syllable charts (bảng ghép âm)
- `/ghep-am/` Bảng ghép âm – ví dụ, the syllable charts with an example word for each syllable
- `/tinh-da-tu/` 静夜思 Tĩnh dạ tứ, Lý Bạch's poem with pinyin, Hán Việt and Vietnamese
- `/flashcards/` Thẻ ghi nhớ, Chinese flip cards: Hán tự on the front, Hán tự, pinyin and nghĩa on the back (plus a card for the tone changes of 不). Each word card has stroke order as still frames and as an animation, a Listen button, a hands-off auto mode, and add/delete words saved in the browser (lookup by characters or pinyin with or without tones, from `cedict.tsv`: CC-CEDICT, CC BY-SA 4.0, shortened, ranked with word counts from jieba, MIT). "Không chắc, tự xếp" finds a word's level in `hsk.tsv`: HSK 2.0 levels 1-6 from drkameleon/complete-hsk-vocabulary, MIT; words on no list go to Ngoài HSK (`hsk: 0`). Licence texts: `flashcards/LICENSES.txt`
- `/viet-chu/` Luyện viết chữ Hán: draw a character in a 3x3 square and have it recognized and looked up, or search a word and draw it from memory or over a faint outline. Recognition runs in the browser (`recog.js`) against `strokes.bin` + `chars.txt` (stroke centre lines from Make Me a Hanzi, Arphic Public License); `dict.tsv` is CC-CEDICT + CVDICT (Vietnamese), CC BY-SA 4.0. `#朋友` at the end of the address opens the page on that word. "Từ đã học" lists the flashcard words by pinyin and meaning only (no characters) and opens one to write from memory; it reads the `BUILTIN` list out of `flashcards/index.html`, as `/radicals/` does, plus the words added or deleted there in the same browser, so keep that list's shape. If a data file changes, raise `V` in `app.js`. Licence texts: `viet-chu/LICENSES.txt`
- `/spanish/` Números en español
- `/travel/` Español para viajar, a 13-lesson travel Spanish course
