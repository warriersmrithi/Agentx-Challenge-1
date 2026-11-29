import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from assistant.store_agent import StoreTools, _extract_filters


PRODUCT = {
    "id": "P0515",
    "name": "Mehrin Wrap Dress, Pink",
    "brand": "Mehrin",
    "category": "dresses",
    "colors": ["pink"],
    "sizes": ["XS", "S", "M"],
    "price": 3399,
    "stock": 4,
}


class HinglishRequestTests(unittest.TestCase):
    def test_full_request_filters_to_matching_mehrin_dress(self):
        tools = StoreTools([PRODUCT])
        filters = _extract_filters(
            "Gulabi Mehrin dress, XS, saadhe teen hazaar tak", tools.products
        )
        self.assertEqual(filters["category"], "Dresses")
        self.assertEqual(filters["colour"], "pink")
        self.assertEqual(filters["brand"], "Mehrin")
        self.assertEqual(filters["size"], "XS")
        self.assertEqual(filters["max_price"], 3500)
        self.assertEqual(tools.search(filters=filters)[0]["id"], "P0515")

    def test_spoken_amount_is_recognized_before_optional_tak(self):
        products = StoreTools([PRODUCT]).products
        filters = _extract_filters("Gulabi Mehrin dress XS saadhe teen hazaar", products)
        self.assertEqual(filters["colour"], "pink")
        self.assertEqual(filters["max_price"], 3500)

    def test_lal_gulabi_resolves_to_last_colour_mentioned(self):
        filters = _extract_filters("lal gulabi", StoreTools([PRODUCT]).products)
        self.assertEqual(filters["colour"], "pink")

    def test_voice_transcription_variants_still_find_the_item(self):
        tools = StoreTools([PRODUCT])
        transcript = "Gulabi Mehra Mehra Mehra Sade Teen hazar"
        filters = _extract_filters(transcript, tools.products)
        self.assertEqual(filters["colour"], "pink")
        self.assertEqual(filters["brand"], "Mehrin")
        self.assertEqual(filters["max_price"], 3500)
        self.assertEqual(tools.search(transcript, filters)[0]["id"], "P0515")

    def test_extra_small_maps_to_xs_without_shorter_small_overwriting_it(self):
        tools = StoreTools([PRODUCT])
        filters = _extract_filters("pink Mehrin dress extra small", tools.products)
        self.assertEqual(filters["size"], "XS")
        self.assertEqual(tools.search(filters=filters)[0]["id"], "P0515")


if __name__ == "__main__":
    unittest.main()
