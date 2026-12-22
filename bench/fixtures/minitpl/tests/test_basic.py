import unittest

from minitpl import TemplateError, render


class Basic(unittest.TestCase):
    def test_vars_and_filters(self):
        self.assertEqual(render("Hi {{ name | title }}!", name="ada"), "Hi Ada!")
        self.assertEqual(render("{{ x | default:'none' }}"), "none")
        self.assertEqual(render("{{ xs | join:', ' }}", xs=[1, 2]), "1, 2")

    def test_dotted(self):
        self.assertEqual(render("{{ u.name }}", u={"name": "Lin"}), "Lin")

    def test_flat_loop(self):
        self.assertEqual(render("{% for x in xs %}{{ loop.index }}={{ x }} {% endfor %}", xs="ab"), "1=a 2=b ")

    def test_if(self):
        t = "{% if ok %}yes{% else %}no{% endif %}"
        self.assertEqual(render(t, ok=1), "yes")
        self.assertEqual(render(t, ok=0), "no")

    def test_errors(self):
        with self.assertRaises(TemplateError):
            render("{{ nope }}")
        with self.assertRaises(TemplateError):
            render("{% for x in xs %}")


if __name__ == "__main__":
    unittest.main()
