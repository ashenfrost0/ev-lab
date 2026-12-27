"""Small, bounded bench calculations. All lengths in the drawing tools are millimetres."""
import ast
import math
import operator
import re

OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
       ast.Div: operator.truediv, ast.Pow: operator.pow, ast.Mod: operator.mod}
FUNCTIONS = {"sqrt": math.sqrt, "sin": math.sin, "cos": math.cos, "tan": math.tan,
             "log10": math.log10, "ln": math.log, "abs": abs}
CONSTANTS = {"pi": math.pi, "e": math.e}


def calculate(expression):
    text = expression.strip().lower().replace("×", "*").replace("÷", "/").replace("^", "**")
    for pattern, symbol in [(r"\bmultiplied by\b|\btimes\b", "*"), (r"\bdivided by\b|\bover\b", "/"),
                            (r"\bplus\b", "+"), (r"\bminus\b", "-"), (r"(?<=\d)\s*x\s*(?=\d)", "*")]:
        text = re.sub(pattern, symbol, text)
    if not text or len(text) > 160:
        raise ValueError("Use a numeric expression under 160 characters.")
    try:
        tree = ast.parse(text, mode="eval")
        if sum(1 for _ in ast.walk(tree)) > 48:
            raise ValueError("Split this calculation into smaller steps.")

        def visit(node):
            if isinstance(node, ast.Constant) and type(node.value) in (int, float):
                value = float(node.value)
            elif isinstance(node, ast.Name) and node.id in CONSTANTS:
                value = CONSTANTS[node.id]
            elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
                value = visit(node.operand) * (-1 if isinstance(node.op, ast.USub) else 1)
            elif isinstance(node, ast.BinOp) and type(node.op) in OPS:
                left, right = visit(node.left), visit(node.right)
                if isinstance(node.op, ast.Pow) and abs(right) > 100:
                    raise ValueError("Use an exponent between −100 and 100.")
                value = OPS[type(node.op)](left, right)
            elif (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and
                  node.func.id in FUNCTIONS and len(node.args) == 1 and not node.keywords):
                value = FUNCTIONS[node.func.id](visit(node.args[0]))
            else:
                raise ValueError("Use numbers, arithmetic, pi, sqrt, sin, cos, tan, ln or log10.")
            if isinstance(value, complex) or not math.isfinite(value) or abs(value) > 1e100:
                raise ValueError("Result is outside the supported real-number range.")
            return value

        return format(visit(tree.body), ".12g")
    except (SyntaxError, ArithmeticError) as exc:
        raise ValueError("Check the expression, units and divisors.") from exc


def size(value, low=0.01, high=5000):
    value = float(value)
    if not math.isfinite(value) or not low <= value <= high:
        raise ValueError(f"Enter a dimension between {low:g} and {high:g} mm.")
    return value


def pattern(width, height, allowance):
    w, h, a = size(width), size(height), size(allowance, 0, 100)
    x, y = w + 2*a, h + 2*a
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{x:g}mm" height="{y:g}mm" viewBox="0 0 {x:g} {y:g}">'
            f'<title>Utility patch · cut {x:g} × {y:g} mm · seam {a:g} mm</title>'
            f'<rect x=".1" y=".1" width="{max(0,x-.2):g}" height="{max(0,y-.2):g}" fill="none" stroke="black" stroke-width=".2"/>'
            f'<rect x="{a:g}" y="{a:g}" width="{w:g}" height="{h:g}" fill="none" stroke="#555" stroke-dasharray="2 1" stroke-width=".2"/></svg>')


def block(width, depth, height):
    w, d, h = map(size, (width, depth, height))
    corners = [(0,0,0),(w,0,0),(w,d,0),(0,d,0),(0,0,h),(w,0,h),(w,d,h),(0,d,h)]
    faces = [((0,0,-1),(0,3,2,1)),((0,0,1),(4,5,6,7)),((0,-1,0),(0,1,5,4)),
             ((1,0,0),(1,2,6,5)),((0,1,0),(2,3,7,6)),((-1,0,0),(3,0,4,7))]
    lines = ["solid ev_calibration_mm"]
    for normal, (a,b,c,d) in faces:
        for triangle in ((a,b,c),(a,c,d)):
            lines.extend(["facet normal " + " ".join(map(str, normal)), "outer loop"])
            for index in triangle:
                lines.append("vertex " + " ".join(f"{v:g}" for v in corners[index]))
            lines.extend(["endloop", "endfacet"])
    return "\n".join(lines + ["endsolid ev_calibration_mm", ""])

