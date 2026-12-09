import xml.etree.ElementTree as ET

from django.test import SimpleTestCase

from apps.integrations.calculations import (
    Unsupported,
    _evaluate,
    _tokenize,
    form_calculations,
    recalculate,
)

FORM_XML = """<?xml version="1.0"?>
<h:html xmlns:h="http://www.w3.org/1999/xhtml">
  <h:head>
    <model>
      <instance><data id="f"><scoring /><sec2 /></data></instance>
      <bind nodeset="/data/scoring/score_license" calculate="if( /data/sec2/q1  = '1', 1, 0) + if( /data/sec2/q2  = '1', 1, 0)"/>
      <bind nodeset="/data/scoring/max_license" calculate="if( /data/sec2/q2  = '2', 1, 2)"/>
      <bind nodeset="/data/scoring/pct_license" calculate="if( /data/scoring/max_license  &gt; 0, round(100 *  /data/scoring/score_license  div  /data/scoring/max_license , 1), 0)"/>
      <bind nodeset="/data/scoring/result_pct" calculate="if( /data/scoring/max_license  &gt; 0, round(100 *  /data/scoring/score_license  div  /data/scoring/max_license , 1), 0)"/>
      <bind nodeset="/data/scoring/unsupported" calculate="jr:choice-name( /data/sec2/q1 , 'x')"/>
    </model>
  </h:head>
</h:html>
"""

INSTANCE_XML = """<?xml version="1.0"?>
<data id="f">
  <scoring>
    <score_license>1</score_license>
    <max_license>2</max_license>
    <pct_license>50</pct_license>
    <result_pct>50</result_pct>
    <unsupported/>
  </scoring>
  <sec2><q1>1</q1><q2>1</q2></sec2>
</data>
"""


class ExpressionTests(SimpleTestCase):
    def evaluate(self, expression, values=None):
        values = values or {}
        return _evaluate(
            _tokenize(expression),
            lambda path: str(values.get(path.rsplit("/", 1)[-1], "")),
        )

    def test_lazy_if_and_comparisons(self):
        self.assertEqual(self.evaluate("if( /data/q1  = '1', 5, 0)", {"q1": "1"}), 5)
        self.assertEqual(self.evaluate("if( /data/q1  = '1', 5, 0)", {"q1": "0"}), 0)

    def test_arithmetic_and_rounding(self):
        self.assertAlmostEqual(self.evaluate("round(100 *  /data/a  div  /data/b , 1)", {"a": 38, "b": 40}), 95.0)
        self.assertAlmostEqual(self.evaluate("round(100 *  /data/a  div  /data/b , 1)", {"a": 1, "b": 3}), 33.3)
        self.assertAlmostEqual(self.evaluate("5 -  /data/a  -  /data/b ", {"a": 1, "b": 2}), 2)

    def test_unknown_function_is_unsupported(self):
        with self.assertRaises(Unsupported):
            self.evaluate("jr:choice-name( /data/a , 'x')", {"a": 1})

    def test_division_by_zero_is_unsupported(self):
        with self.assertRaises(Unsupported):
            self.evaluate(" /data/a  div  /data/b ", {"a": 1, "b": 0})


class RecalculateTests(SimpleTestCase):
    def test_calculations_are_read_from_the_form(self):
        calculations = form_calculations(FORM_XML)
        self.assertEqual(
            calculations["/data/scoring/score_license"],
            "if( /data/sec2/q1  = '1', 1, 0) + if( /data/sec2/q2  = '1', 1, 0)",
        )
        self.assertIn("/data/scoring/result_pct", calculations)

    def test_patched_answers_change_the_score(self):
        root = ET.fromstring(INSTANCE_XML)
        recalculate(root, form_calculations(FORM_XML))
        self.assertEqual(root.find("scoring/score_license").text, "2")
        self.assertEqual(root.find("scoring/result_pct").text, "100")

        root.find("sec2/q1").text = "0"
        self.assertGreater(recalculate(root, form_calculations(FORM_XML)), 0)
        self.assertEqual(root.find("scoring/score_license").text, "1")
        self.assertEqual(root.find("scoring/result_pct").text, "50")

    def test_unsupported_calculations_keep_their_value(self):
        root = ET.fromstring(INSTANCE_XML)
        recalculate(root, form_calculations(FORM_XML))
        self.assertEqual(root.find("scoring/unsupported").text, None)
