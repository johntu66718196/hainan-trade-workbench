"""Chinese/Latin index tokens shared by the offline builder and reader."""

import re
import unicodedata


_RUN = re.compile(r"[\u3400-\u9fff]+|[a-z]+|\d+(?:\.\d+)?")
_INLINE_SPACE = re.compile(r"(?<=[\u3400-\u9fff])[ \t　]+(?=[\u3400-\u9fff])")


def normalize(text):
    return _INLINE_SPACE.sub(
        "", unicodedata.normalize("NFKC", str(text or "")).casefold()
    )


def tokens(text):
    """Overlapping Chinese bigrams also find words absent from a segmenter dictionary.

    Full ASCII words and digit runs are kept intact (especially HS codes).
    Repetition is retained for FTS term frequency. No model or network call.
    """
    out = []
    for match in _RUN.finditer(normalize(text)):
        word = match[0]
        if len(word) > 1 and "\u3400" <= word[0] <= "\u9fff":
            out.extend(word[i : i + 2] for i in range(len(word) - 1))
        else:
            out.append(word)
    return out
