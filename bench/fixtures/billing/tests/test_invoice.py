import unittest

from billing.discounts import discount_cents
from billing.invoice import build_invoice
from billing.tax import tax_cents


class Invoice(unittest.TestCase):
    def test_simple(self):
        inv = build_invoice("c1", [("TEA-01", 2)])
        self.assertEqual((inv["subtotal"], inv["discount"], inv["tax"], inv["total"]), (900, 0, 162, 1062))

    def test_gold_bulk(self):
        inv = build_invoice("c2", [("KET-01", 3)])
        self.assertEqual(inv["subtotal"], 10497)
        self.assertEqual(inv["discount"], discount_cents(10497, "gold"))

    def test_export_no_tax(self):
        self.assertEqual(build_invoice("c3", [("MUG-01", 1)])["tax"], 0)

    def test_tax_rounds_half_up(self):
        self.assertEqual(tax_cents(25, "KA"), 5)


if __name__ == "__main__":
    unittest.main()
