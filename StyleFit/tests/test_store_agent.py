import unittest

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
        products = [PRODUCT]
        filters = _extract_filters(
            "Gulabi Mehrin dress, XS, saadhe teen hazaar tak", products
        )
        self.assertEqual(filters["category"], "Dresses")
        self.assertEqual(filters["colour"], "pink")
        self.assertEqual(filters["brand"], "Mehrin")
        self.assertEqual(filters["size"], "XS")
        self.assertEqual(filters["max_price"], 3500)
        self.assertEqual(StoreTools(products).search(filters=filters)[0]["id"], "P0515")

    def test_spoken_amount_is_recognized_before_optional_tak(self):
        filters = _extract_filters(
            "Gulabi Mehrin dress XS saadhe teen hazaar", [PRODUCT]
        )
        self.assertEqual(filters["colour"], "pink")
        self.assertEqual(filters["max_price"], 3500)


if __name__ == "__main__":
    unittest.main()
