"""Look up a food's material and preparation in separate levels of a tariff heading."""
from typing import NamedTuple
import re
import unicodedata


class HeadingClue(NamedTuple):
    heading: str
    words: tuple[str, ...]
    basis: str

    def matches(self, code, title):
        if self.heading == "0813":
            fruit, = self.words
            named = {part.removesuffix("干") for level in title.split(" › ")[1:] for part in re.split("[、及，]", level)}
            return code.startswith(self.heading) and fruit in named
        return code.startswith(self.heading) and all(word in title for word in self.words)


def heading_clues(query):
    name = re.sub(r"[\s()（）-]", "", unicodedata.normalize("NFKC", query))
    if re.fullmatch(r"(?:烘焙|烘焙过的|焙炒|烘焙的|熟)咖啡豆|咖啡熟豆", name):
        return [HeadingClue("0901", (" › 已焙炒的咖啡",), "按已焙炒的咖啡查找，还需核对是否脱咖啡因。")]

    animal = re.search(r"([牛猪鸡鸭])肉", name)
    if not animal:
        fruit = re.fullmatch(r"(?:风干|干制|干)([\u4e00-\u9fff]{1,6})|([\u4e00-\u9fff]{1,6})干(?:片)?", name)
        if fruit:
            subject = fruit[1] or fruit[2]
            if subject == "葡萄":
                return [HeadingClue("0806", ("葡萄", " › 干的"), "按葡萄及其干制状态查找。")]
            # 08.13 enumerates named dried fruits. Its unnamed residual entry
            # cannot establish a match for an arbitrary fruit or snack.
            if subject not in ("其他", "其他干果", "果", "干果", "肉"):
                return [HeadingClue("0813", (subject,), "按干果目录中列出的果名查找，请核对实际原料和制法。")]
        return []
    species = animal[1]
    form = name[:animal.start()] + name[animal.end():]
    # Consume the whole product name. Flavoured snacks, pet food and machines
    # containing a meat name must not obtain the headings for the meat itself.
    if not form or not re.fullmatch(r"(?:风干|烘干|干制|干燥|干|烟熏|熏制|盐腌|盐渍|烤制|烘烤|烤|卤制|油炸|煮熟|熟制|熟|调味|罐头|冷冻|冰冻|冻|冷藏|冰鲜|鲜|生|原料|去骨|脱骨|带骨|整头|半头|片|条|粒|脯|的)+", form):
        return []
    dried = bool(re.search("干|熏|盐腌|盐渍|脯", form))
    cooked = bool(re.search("烤|卤制|熟|油炸|调味|罐头", form))
    frozen = bool(re.search("冻", form))
    chilled = bool(re.search("冷藏|冰鲜|鲜", form))
    if frozen and chilled:
        return []
    cut = ("去骨",) if re.search("去骨|脱骨", form) else ("带骨",) if "带骨" in form else ("半头",) if "头" in form else ()
    if not dried and not cooked:
        if species == "牛" and (frozen or chilled or "生" in form or "原料" in form or cut):
            families = ("0202",) if frozen else ("0201",) if chilled else ("0201","0202")
            return [HeadingClue(family, ("牛肉",) + cut,
                                "原料需区分鲜冷或冷冻，再核对是整头、半头、带骨肉还是去骨肉。") for family in families]
        return []
    clues = []
    further_preparation = re.search("烤|卤制|油炸|调味|罐头", form)
    if dried and not further_preparation and species in ("牛", "猪"):
        clues.append(HeadingClue("0210", (" › " + species + "肉",) + cut,
                                 "若只经干制、熏制或盐腌，可核对这一项。"))
    # The same retail name can describe a cooked, seasoned product.
    if dried or cooked:
        words = (" › " + species + "的", "罐头") if "罐头" in form else (" › " + species + "的",)
        clues.append(HeadingClue("1602", words, "若经过熟制等进一步加工，按实际配料、加工方式和包装核对这一项。"))
    return clues


def match_basis(clues, code, title, query):
    for clue in clues:
        if clue.heading == "1602" and "罐头" in title and "罐头" not in query:
            continue
        if clue.matches(code, title):
            return clue.basis
    return ""
