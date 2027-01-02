"use strict";
(() => {
  var Bn = Object.defineProperty;
  var On = (e, t, n) => (t in e ? Bn(e, t, { enumerable: !0, configurable: !0, writable: !0, value: n }) : (e[t] = n));
  var X = (e, t, n) => On(e, typeof t != "symbol" ? t + "" : t, n);
  var M,
    vt,
    Rn,
    J,
    Ge,
    Te,
    wt,
    ke,
    kt,
    Ke,
    Ze,
    Vn,
    de = Symbol.for("pv"),
    Me = {},
    ze = [],
    Nn = /^m(i|n|o|s|text|space)$/,
    $t = Array.isArray,
    St = ze.slice,
    ne = Object.assign;
  function te(e) {
    e && e.parentNode && e.remove();
  }
  function $e(e, t, n, a, o) {
    var i = {
      type: e,
      props: t,
      key: n,
      ref: a,
      __k: null,
      __: null,
      __b: 0,
      __e: null,
      __c: null,
      constructor: de,
      __v: o || ++vt,
      __i: -1,
      __u: 0,
    };
    return (!o && M.vnode && M.vnode(i), i);
  }
  function j(e) {
    return e.children;
  }
  function Se(e, t) {
    ((this.props = e), (this.context = t), (this.__g = 0));
  }
  function se(e, t) {
    if (t != null) {
      for (var n; t < e.__k.length; t++) if ((n = e.__k[t]) && n.__e) return n.__e;
      if (typeof e.type != "function" || e.props.__P) return null;
    }
    return e.__ && se(e.__, e.__i + 1);
  }
  function yt(e) {
    ((8 & e.__g || ((e.__g |= 8), J.push(e), Te++)) && Ge == M.debounceRendering) ||
      ((Ge = M.debounceRendering) || queueMicrotask)(xt);
  }
  function xt() {
    try {
      for (var e, t, n, a, o, i, l, c = 1; J.length;)
        if (
          (M.__k && M.__k(),
          J.length > c && J.sort(wt),
          (e = J.shift()),
          (c = J.length),
          e &&
            8 & e.__g &&
            (o = e.__P) &&
            ((a = (t = e.__v).__e),
            (i = []),
            (l = []),
            ((n = ne({ constructor: de }, t)).__v = t.__v + 1),
            M.vnode && M.vnode(n),
            Ye(o, n, t, e.__n, o.namespaceURI, 32 & t.__u ? [a] : null, i, a || se(t), 32 & t.__u, l),
            (n.__v = t.__v),
            (n.__.__k[n.__i] = n),
            jt(i, n, l),
            (t.__ = t.__e = null),
            n.__e != a))
        )
          for (; (n = n.__) && n.__c && !n.props.__P;)
            ((n.__e = null),
              n.__k.some(function (u) {
                return u && (n.__e = u.__e);
              }));
    } finally {
      (Te = J.length) && (Ge || queueMicrotask)(xt);
    }
  }
  function Tt(e, t, n, a, o, i, l, c, u, d, r) {
    var f,
      h,
      p,
      _,
      v,
      y,
      g,
      b = a.__k || ze;
    for ($t(t) || (t = [t]), u = Un(n, t, b, u, (y = t.length)), f = 0; f < y; f++)
      (p = n.__k[f]) != null &&
        ((h = (~p.__i && b[p.__i]) || Me),
        (p.__i = f),
        (g = Ye(e, p, h, o, i, l, c, u, d, r)),
        (_ = p.__e),
        (h.ref != p.ref || 8 & h.__u) && (h.ref && Xe(h.ref, null, p, h), p.ref && r.push(p.ref, p.__c || _, p)),
        (v = v || _),
        !(4 & p.__u) || (p.__v && u && u == h.__e && typeof p.type == "function")
          ? typeof p.type == "function" && g !== void 0
            ? (u = g)
            : _ && (u = _.nextSibling)
          : (u = Mt(p, u, e, !h.__v)),
        h.__ && (h.__ = h.__e = null),
        (p.__u &= -21));
    return ((n.__e = v), u);
  }
  function Un(e, t, n, a, o) {
    var i,
      l,
      c,
      u,
      d,
      r,
      f,
      h,
      p,
      _ = n.length,
      v = _,
      y = 0,
      g = 0,
      b = (e.__k = Array(o));
    for (i = 0; i < o; i++)
      (l = t[i]) != null && typeof l != "boolean" && typeof l != "function"
        ? (typeof l != "object" || l.constructor === String
            ? (l = b[i] = $e(null, l))
            : $t(l)
              ? (l = b[i] = $e(j, { children: l }))
              : l.constructor === de && l.__b
                ? (l = b[i] = $e(l.type, l.props, l.key, l.ref, l.__v))
                : (b[i] = l),
          (u = i + y),
          (l.__ = e),
          (l.__b = e.__b + 1),
          (c = null),
          ~(d = l.__i = Fn(l, n, u, v)) && (v--, (c = n[d]) && (c.__u |= 2)),
          c && c.__v
            ? ((l.__u |= 16), d == u - 1 ? y-- : d == u + 1 ? y++ : d != u && (d > u ? y-- : y++, (g = 1)))
            : (~d || (o > _ ? y-- : o < _ && y++), typeof l.type != "function" && (l.__u |= 4)))
        : (b[i] = null);
    if (g) {
      for (r = [], f = [], i = 0; i < o; i++)
        if ((l = b[i]) && 16 & l.__u) {
          for (y = 0, h = r.length; y < h;) r[(p = (y + h) >> 1)] < l.__i ? (y = p + 1) : (h = p);
          ((r[y] = l.__i), (f[i] = y + 1));
        }
      for (y = r.length; i--;) f[i] && (f[i] == y ? y-- : (b[i].__u |= 4));
    }
    if (v) for (i = 0; i < _; i++) !(c = n[i]) || 2 & c.__u || (c.__e == a && (a = se(c)), Je(c, c));
    return a;
  }
  function Mt(e, t, n, a) {
    var o, i, l, c, u;
    if (typeof e.type == "function") {
      if (e.props.__P) return t;
      if ((o = e.__k)) for (i = 0; i < o.length; i++) (l = o[i]) && ((l.__ = e), (t = Mt(l, t, n, !1)));
      return t;
    }
    for (t && !t.parentNode && (t = se(e)) && !t.parentNode && (t = null), c = e.__e, u = t; u && u.nodeType == 8;)
      u = u.nextSibling;
    for (
      c != u && (!a && n.moveBefore && c.parentNode ? n.moveBefore(c, t) : n.insertBefore(c, t || null)), t = c;
      (t = t && t.nextSibling) && t.nodeType == 8 && !t.data.startsWith("$s");
    );
    return t;
  }
  function Fn(e, t, n, a) {
    var o,
      i = e.key,
      l = e.type,
      c = t[n],
      u = c && !(2 & c.__u);
    if ((c === null && i == null) || (u && i == c.key && l == c.type)) return n;
    if (a > (u ? 1 : 0)) {
      for (o = n - 1; o >= 0; o--) if ((c = t[o]) && !(2 & c.__u) && i == c.key && l == c.type) return o;
      for (o = n + 1; o < t.length; o++) if ((c = t[o]) && !(2 & c.__u) && i == c.key && l == c.type) return o;
    }
    return -1;
  }
  function bt(e, t, n) {
    (n == null && (n = ""), t[0] == "-" ? e.setProperty(t, n) : (e[t] = n));
  }
  function we(e, t, n, a, o) {
    var i, l;
    if (t == "style")
      if (typeof n == "string") e.style.cssText = n;
      else {
        if ((typeof a == "string" && (e.style.cssText = a = ""), a)) for (t in a) (n && t in n) || bt(e.style, t);
        if (n) for (t in n) (a && n[t] === a[t]) || bt(e.style, t, n[t]);
      }
    else if (t[0] == "o" && t[1] == "n")
      (typeof n != "function" && (n = null),
        ((e.__e || (e.__e = {}))[t] = n),
        (n && typeof a == "function") ||
          ((l = Ze[t] || (Ze[t] = Wn(t))),
          ((e.__a || (e.__a = {}))[t] = Ke),
          (i = t != (t = t.replace(kt, "$1"))),
          (t = t.slice(2))[0] < "a" && (t = t.toLowerCase()),
          n ? e.addEventListener(t, l, i) : e.removeEventListener(t, l, i)));
    else {
      if (o == "http://www.w3.org/2000/svg") t = t.replace(/xlink(H|:h)/, "h").replace(/sName$/, "s");
      else if (
        t != "width" &&
        t != "height" &&
        t != "href" &&
        t != "list" &&
        t != "form" &&
        t != "tabIndex" &&
        t != "download" &&
        t != "rowSpan" &&
        t != "colSpan" &&
        t != "role" &&
        t != "popover" &&
        t in e
      )
        try {
          return void (e[t] = n ?? "");
        } catch {}
      if (typeof n == "function") return;
      n == null || (n === !1 && t[4] != "-")
        ? e.removeAttribute(t)
        : e.setAttribute(t, t == "popover" && n == 1 ? "" : n);
    }
  }
  function Wn(e) {
    return function (t) {
      var n = this.__e;
      if (n) {
        if (((n = n[e]), t[ke] == null)) t[ke] = Ke++;
        else if (t[ke] < this.__a[e]) return;
        return n(M.event ? M.event(t) : t);
      }
    };
  }
  function Ye(e, t, n, a, o, i, l, c, u, d) {
    var r,
      f,
      h,
      p,
      _,
      v,
      y,
      g,
      b,
      k,
      $,
      w,
      S,
      x,
      z,
      A,
      V,
      F,
      N = t.type;
    if (t.constructor !== de) return null;
    (128 & n.__u &&
      ((u = 32 & n.__u), (r = n.__c.__z)) &&
      ((t.__u |= u), (f = i = []), r.nodeType == 8 ? (c = xe(r, i)) : i.push(r), (c = i[0] || c)),
      (r = M.__b) && r(t));
    e: if (typeof N == "function") {
      h = l.length;
      try {
        if (
          ((g = t.props),
          (b = (r = N.prototype) && r.render),
          (k = (r = N.contextType) && a[r.__c]),
          ($ = r ? (k ? k.props.value : r.__) : a),
          (p = n.__c)
            ? ((t.__c = p), 2 & p.__g && (p.__g |= 1))
            : (b ? (t.__c = p = new N(g, $)) : ((t.__c = p = new Se(g, $)), (p.constructor = N), (p.render = Gn)),
              k && k.sub(p),
              p.state || (p.state = {}),
              (p.__n = a),
              (p.__g |= 8),
              (p.__h = []),
              (p.__k = [])),
          b &&
            (p.__s || (p.__s = p.state),
            N.getDerivedStateFromProps &&
              (p.__s == p.state && (p.__s = ne({}, p.__s)), ne(p.__s, N.getDerivedStateFromProps(g, p.__s)))),
          (_ = p.props),
          (v = p.state),
          (p.__v = t),
          n.__c)
        ) {
          if (
            (g !== _ &&
              b &&
              !N.getDerivedStateFromProps &&
              p.componentWillReceiveProps &&
              p.componentWillReceiveProps(g, $),
            (t.__v == n.__v && !(8 & p.__g)) ||
              (!(4 & p.__g) && p.shouldComponentUpdate && p.shouldComponentUpdate(g, p.__s, $) === !1))
          ) {
            (t.__v != n.__v && ((p.props = g), (p.state = p.__s), (p.__g &= -9)),
              (t.__e = n.__e),
              (t.__k = n.__k),
              t.__k.some(function (L) {
                L && (L.__ = t);
              }),
              ze.push.apply(p.__h, p.__k),
              (p.__k = []),
              p.__h.length && l.push(p),
              (c = se(n)));
            break e;
          }
          (p.componentWillUpdate && p.componentWillUpdate(g, p.__s, $),
            b &&
              p.componentDidUpdate &&
              p.__h.push(function () {
                p.componentDidUpdate(_, v, y);
              }));
        } else
          (b && !N.getDerivedStateFromProps && p.componentWillMount && p.componentWillMount(),
            b && p.componentDidMount && p.__h.push(p.componentDidMount));
        ((p.context = $), (p.props = g), (p.__P = e), (p.__g &= -5), (w = M.__r), (S = b ? 1 : 25));
        do ((p.__g &= -9), w && w(t), (r = p.render(p.props, (p.state = p.__s), p.context)));
        while (8 & p.__g && --S);
        (b && (ze.push.apply(p.__h, p.__k), (p.__k = [])),
          (p.state = p.__s),
          p.getChildContext && (a = ne({}, a, p.getChildContext())),
          b && n.__c && p.getSnapshotBeforeUpdate && (y = p.getSnapshotBeforeUpdate(_, v)),
          (x = r && r.type === j && r.key == null ? r.props.children : r),
          g.__P &&
            ((r = c),
            (o = (e = g.__P).namespaceURI),
            (u = i = null),
            n.props &&
              n.props.__P != e &&
              (n.__k.some(function (L) {
                L && Je(L, L);
              }),
              (n.__k = null)),
            (c = n.__k && se(n, 0))),
          (c = Tt(e, x, t, n, a, o, i, l, c, u, d)),
          g.__P && ((t.__e = null), (c = r)),
          (t.__u &= -161),
          f && f.some(te),
          p.__h.length && l.push(p),
          1 & p.__g && (p.__g &= -4));
      } catch (L) {
        if (((l.length = h), (t.__v = null), u || i))
          if (L && L.then) {
            if (((t.__u |= 128 | u), i)) {
              for (~(V = i.indexOf(c || void 0)) || (V = i.length); (F = i[V - 1]) && F.nodeType == 8;) V--;
              for (; V < i.length; V++)
                if ((F = i[V]))
                  if (((i[V] = null), z)) {
                    if (F == A) break;
                  } else {
                    if (F.nodeType != 8) break;
                    F.data.startsWith("$s") && (A = xe((z = F)));
                  }
            }
            if (!z) {
              for (; c && c.nodeType == 8 && c.nextSibling;) c = c.nextSibling;
              z = c;
            }
            ((r = xe((z = t.__c.__z || (t.__c.__z = z)))) ? ((t.__e = z), (c = r)) : (t.__e = c),
              (c = c && c.nextSibling));
          } else i && i.some(te);
        else t.__e = n.__e;
        (t.__k || (t.__k = n.__k || []),
          t.__k.some(function (ue) {
            ue && (ue.__ = t);
          }),
          (L && L.then) || zt(t),
          (r = n.__c) && r.__v != t && ((t.__c = r).__v = t),
          M.__e(L, t, n));
      }
    } else c = t.__e = In(n.__e, t, n, a, o, i, l, u, d, e);
    return ((r = M.diffed) && r(t), c);
  }
  function xe(e, t) {
    if (e && e.nodeType == 8 && e.data.startsWith("$s"))
      for (var n = 1; (e = e.nextSibling);) {
        if (e.nodeType == 8) {
          if (e.data.startsWith("$s")) n++;
          else if (e.data.startsWith("/$s") && !--n) return e;
        }
        t && t.push(e);
      }
  }
  function zt(e) {
    e && (e.__c && (e.__c.__g |= 4), e.__k && e.__k.some(zt));
  }
  function jt(e, t, n) {
    for (var a = 0; a < n.length;) Xe(n[a++], n[a++], n[a++]);
    (M.__c && M.__c(t, e),
      e.some(function (o) {
        try {
          ((e = o.__h),
            (o.__h = []),
            e.some(function (i) {
              i.call(o);
            }));
        } catch (i) {
          M.__e(i, o.__v);
        }
      }));
  }
  function In(e, t, n, a, o, i, l, c, u, d) {
    var r,
      f,
      h,
      p,
      _,
      v,
      y,
      g,
      b = n.props || Me,
      k = t.props,
      $ = t.type;
    if (
      ($ == "svg"
        ? (o = "http://www.w3.org/2000/svg")
        : $ == "math"
          ? (o = "http://www.w3.org/1998/Math/MathML")
          : o || (o = "http://www.w3.org/1999/xhtml"),
      i)
    ) {
      for (r = 0; r < i.length; r++)
        if ((_ = i[r]) && ($ ? _.localName == $ : _.nodeType == 3)) {
          ((e = _), (i[r] = null));
          break;
        }
    }
    if (!e) {
      if (((g = d.ownerDocument || document), !$)) return g.createTextNode(k);
      ((e = g.createElementNS(o, $, k.is ? k : d)), c && (M.__m && M.__m(t, i), (c = !1)), (i = null));
    }
    if ($) {
      if (
        ((d = ($ == "template" && e.content) || e),
        (i = $ == "textarea" && k.defaultValue != null ? null : i && St.call(d.childNodes)),
        !c && i)
      )
        for (b = {}, r = 0; r < e.attributes.length; r++) b[(_ = e.attributes[r]).name] = _.value;
      for (r in b)
        ((_ = b[r]),
          r == "dangerouslySetInnerHTML"
            ? (h = _)
            : r == "children" ||
              r in k ||
              (r == "value" && "defaultValue" in k) ||
              (r == "checked" && "defaultChecked" in k) ||
              we(e, r, null, _, o));
      for (r in k)
        ((_ = k[r]),
          r == "children"
            ? (p = _)
            : r == "dangerouslySetInnerHTML"
              ? (f = _)
              : r == "value"
                ? (v = _)
                : r == "checked"
                  ? (y = _)
                  : (c && typeof _ != "function") || b[r] === _ || we(e, r, _, b[r], o));
      (f
        ? (c || (h && (f.__html == h.__html || f.__html == e.innerHTML)) || (e.innerHTML = f.__html), (t.__k = []))
        : (h && (e.textContent = ""),
          ($ == "foreignObject" || (o == "http://www.w3.org/1998/Math/MathML" && Nn.test($))) &&
            (o = "http://www.w3.org/1999/xhtml"),
          Tt(d, p, t, n, a, o, i, l, i ? i[0] : n.__k && se(n, 0), c, u),
          i && i.some(te)),
        (c && $ != "textarea") ||
          ((r = "value"),
          $ == "progress" && v == null
            ? e.removeAttribute(r)
            : v == null || (v === e[r] && ($ != "progress" || v)) || we(e, r, v, b[r], o),
          (r = "checked"),
          y != null && y != e[r] && we(e, r, y, b[r], o)));
    } else b === k || (c && e.data == k) || (e.data = k);
    return e;
  }
  function Xe(e, t, n, a) {
    try {
      typeof e == "function"
        ? t
          ? (t.__x = e(t) || 1)
          : a && (a = a.__c || a.__e) && (t = a.__x) && ((a.__x = null), typeof t == "function" ? t() : e(null))
        : (e.current = t);
    } catch (o) {
      M.__e(o, n);
    }
  }
  function Je(e, t, n) {
    var a, o, i, l;
    if (
      (M.unmount && M.unmount(e), !(a = e.ref) || (a.current && a.current != e.__e) || Xe(a, null, t, e), (a = e.__c))
    ) {
      if (a.componentWillUnmount)
        try {
          a.componentWillUnmount();
        } catch (c) {
          M.__e(c, t);
        }
      a.__P = a.__n = null;
    }
    if ((a = e.__k))
      for (l = 0; l < a.length; l++) a[l] && Je(a[l], t, typeof e.type != "function" || (n && !e.props.__P));
    (n || ((a = e.__c) && (a = a.__z) && (o = xe(a, (i = []))) && (a == e.__e && i.some(te), te(o), te(a)), te(e.__e)),
      (e.__e = e.__c = e.__ = null));
  }
  function Gn(e, t, n) {
    return this.constructor(e, n);
  }
  function Et(e, t) {
    var n, a, o, i;
    (M.__ && M.__(e, t),
      t.nodeType == 9 && (t = t.documentElement),
      (a = (n = e && 32 & e.__u) ? null : t.__k),
      (t.__k = $e(j, { children: [e] })),
      (o = []),
      (i = []),
      Ye(
        t,
        t.__k,
        a || Me,
        Me,
        t.namespaceURI,
        a ? null : t.firstChild ? St.call(t.childNodes) : null,
        o,
        a ? a.__e : t.firstChild,
        n,
        i,
      ),
      jt(o, t.__k, i),
      (t.__k.props.children = null));
  }
  ((M = {
    __e: function (e, t, n, a) {
      for (var o, i, l; (t = t.__);)
        if ((o = t.__c) && (t = o.__v) && !(1 & o.__g)) {
          o.__g |= 4;
          try {
            if (
              ((l = (i = o.constructor) && i.getDerivedStateFromError) && o.setState(i.getDerivedStateFromError(e)),
              o.componentDidCatch && (o.componentDidCatch(e, a || {}), (l = 1)),
              l && 8 & o.__g)
            )
              return void (o.__g |= 2);
          } catch (c) {
            e = c;
          }
        }
      throw ((Te = 0), e);
    },
  }),
    (vt = 0),
    (Rn = function (e) {
      return e != null && e.constructor === de;
    }),
    (Se.prototype.setState = function (e, t) {
      var n = this.__s;
      ((n && n != this.state) || (n = this.__s = ne({}, this.state)),
        typeof e == "function" && (e = e(ne({}, n), this.props)),
        e && (ne(n, e), this.__v && (t && this.__k.push(t), yt(this))));
    }),
    (Se.prototype.forceUpdate = function (e) {
      this.__v && ((this.__g |= 4), e && this.__h.push(e), yt(this));
    }),
    (Se.prototype.render = j),
    (J = []),
    (Te = 0),
    (wt = function (e, t) {
      return e.__v.__b - t.__v.__b;
    }),
    (ke = Symbol()),
    (kt = /(PointerCapture)$|Capture$/i),
    (Ke = 0),
    (Ze = {}),
    (Vn = 0));
  var Bt,
    U,
    Ct,
    Qe = Object.is,
    je = 0,
    Ot = [],
    Ee = [],
    H = M,
    Pt = H.__r,
    Lt = H.diffed,
    Ht = H.__c,
    At = H.unmount;
  function Ce(e) {
    var t = Bt++;
    (H.__h && H.__h(U, t, je || e), (je = 0));
    var n = U.__H || (U.__H = { __: [], __h: [] });
    return n.__[t] || (n.__[t] = {});
  }
  function I(e) {
    return ((je = 1), Zn(Vt, e));
  }
  function Zn(e, t, n) {
    var a,
      o = Ce(2);
    return (
      (o.t = e),
      o.__c ||
        ((o.__ = [
          n ? n(t) : Vt(void 0, t),
          function (i) {
            var l = (o.__N || o.__)[0],
              c = o.t(l, i);
            Qe(l, c) || ((o.__N = [c, o.__[1]]), o.__c.setState({}));
          },
        ]),
        (o.__c = U),
        U.__f ||
          ((U.__f = !0),
          (U.shouldComponentUpdate =
            ((a = U.shouldComponentUpdate),
            function (i, l, c) {
              var u = this.__H;
              if (!u) return !0;
              var d = !1,
                r = this.props != i;
              if (
                (u.__.some(function (h) {
                  h.__N && ((d = !0), Qe(h.__[0], h.__N[0]) || (r = !0));
                }),
                a)
              ) {
                var f = a.call(this, i, l, c);
                return d ? f || r : f;
              }
              return !d || r;
            })))),
      o.__
    );
  }
  function Q(e, t) {
    var n = Ce(3);
    !H.__s && tt(n.__H, t) && ((n.__P = !0), (n.__ = e), (n.u = t), U.__H.__h.push(n));
  }
  function B(e, t) {
    var n = Ce(4);
    !H.__s && tt(n.__H, t) && ((n.__P = !1), (n.__ = e), (n.u = t), U.__h.push(n));
  }
  function T(e) {
    return (
      (je = 5),
      Kn(function () {
        return { current: e };
      }, [])
    );
  }
  function Kn(e, t) {
    var n = Ce(7);
    return (tt(n.__H, t) && ((n.__ = e()), (n.__H = t)), n.__);
  }
  function Rt(e) {
    for (
      var t,
        n = [],
        a = function () {
          try {
            fe(t);
          } catch (o) {
            e
              ? H.__e(o, { __: (t = t.__P) && t.__v })
              : ((t.__c = function () {
                  throw o;
                }),
                n.push(t));
          }
        };
      (t = Ee.shift());
    )
      a();
    Ee = n;
  }
  function Yn() {
    var e;
    do
      for (Rt(1); (e = Ot.shift());) {
        var t = e.__H;
        if (e.__P && t)
          try {
            (t.__h.some(fe), t.__h.some(et), (t.__h = []));
          } catch (n) {
            ((t.__h = []), H.__e(n, e.__v));
          }
      }
    while (Ee.length);
  }
  ((H.__k = Rt),
    (H.__r = function (e) {
      Pt && Pt(e);
      var t = e.__c,
        n = t.__H;
      (n &&
        (U == t ? (t.__h = []) : (n.__h.some(fe), n.__h.some(et)),
        (n.__h = []),
        n.__.some(function (a) {
          (a.__N && (a.__ = a.__N), (a.u = a.__N = void 0));
        })),
        (U = t),
        (Bt = 0));
    }),
    (H.diffed = function (e) {
      Lt && Lt(e);
      var t = e.__c;
      (t &&
        t.__H &&
        (t.__H.__h.length && qt(Ot.push(t)),
        t.__H.__.some(function (n) {
          n.u && (n.__H = n.u);
        })),
        (U = null));
    }),
    (H.__c = function (e, t) {
      (t.some(function (n) {
        try {
          (n.__h.some(fe),
            (n.__h = n.__h.filter(function (a) {
              return !a.__ || et(a);
            })));
        } catch (a) {
          n.__h = [
            function () {
              throw a;
            },
          ];
        }
      }),
        Ht && Ht(e, t));
    }),
    (H.unmount = function (e) {
      At && At(e);
      var t,
        n,
        a = e.__c;
      a &&
        a.__H &&
        (a.__H.__.some(function (o) {
          try {
            if (o.__P && o.__c) {
              if (n === void 0) {
                for (n = e.__; n && (!n.__c || !n.__c.__P);) n = n.__;
                n = n && n.__c;
              }
              ((o.__P = n), qt(Ee.push(o)));
            } else fe(o);
          } catch (i) {
            t = i;
          }
        }),
        (a.__H = void 0),
        t && H.__e(t, a.__v));
    }));
  var Dt = typeof requestAnimationFrame == "function";
  function Xn(e) {
    var t = function () {
        (clearTimeout(n), Dt && cancelAnimationFrame(a), setTimeout(e));
      },
      n = setTimeout(t, 35),
      a = Dt && requestAnimationFrame(t);
  }
  function qt(e) {
    (e != 1 && Ct == H.requestAnimationFrame) || ((Ct = H.requestAnimationFrame) || Xn)(Yn);
  }
  function fe(e) {
    var t = e.__c;
    typeof t == "function" && ((e.__c = void 0), t());
  }
  function et(e) {
    e.__c = e.__();
  }
  function tt(e, t) {
    return (
      !e ||
      e.length != t.length ||
      t.some(function (n, a) {
        return !Qe(n, e[a]);
      })
    );
  }
  function Vt(e, t) {
    return typeof t == "function" ? t(e) : t;
  }
  var W = (e) => (e === "a" ? "b" : "a"),
    C = (e) => e.status === "finished" || e.status === "walkover",
    D = (e) => e.sets.reduce((t, [n, a]) => (n > a ? [t[0] + 1, t[1]] : [t[0], t[1] + 1]), [0, 0]),
    Z = (e, t) => (t && e.a === t ? "a" : t && e.b === t ? "b" : null),
    st = (e) => !!e && Math.max(...e) >= 11 && Math.abs(e[0] - e[1]) > 1,
    ae = (e) => (e.status === "playing" && e.server && !e.timeout && !st(e.now) ? e.server : null),
    nt = (e) => (e < 20 ? Math.floor(e / 2) : 10 + (e - 20)),
    Jn = (e, t, n) => ((nt(t[0] + t[1]) - nt(n[0] + n[1])) % 2 === 0 ? e : W(e)),
    Qn = (e) => [...new Set(e.map((t) => t.won))].sort((t, n) => n - t).map((t) => e.filter((n) => n.won === t)),
    G = ([e, t]) => e - t;
  function Nt(e, t) {
    return e.map((n) => {
      let a = { player: n, played: 0, won: 0, lost: 0, sets: [0, 0], points: [0, 0] };
      for (let o of t) {
        let i = Z(o, n);
        if (!i || !C(o)) continue;
        (a.played++, o.winner === n ? a.won++ : a.lost++);
        let l = i === "a" ? 0 : 1,
          c = D(o);
        ((a.sets[0] += c[l]), (a.sets[1] += c[1 - l]));
        for (let u of o.sets) ((a.points[0] += u[l]), (a.points[1] += u[1 - l]));
      }
      return a;
    });
  }
  function he(e, t) {
    let n = e.matches.filter((u) => u.group === t.id),
      a = Nt(t.players, n),
      o = [],
      i = [],
      l = (u, d) =>
        G(d.sets) - G(u.sets) || G(d.points) - G(u.points) || t.players.indexOf(u.player) - t.players.indexOf(d.player);
    for (let u of Qn(a))
      if (u.length === 2) {
        let d = n.find((r) => C(r) && u.every((f) => Z(r, f.player)));
        i.push(...u.sort((r, f) => (d ? (d.winner === r.player ? -1 : 1) : l(r, f))));
      } else if (u.length > 2 && u.some((d) => d.played)) {
        let d = u.map((h) => h.player),
          r = n.filter((h) => d.includes(h.a) && d.includes(h.b)),
          f = Nt(d, r);
        if (
          (f.sort(
            (h, p) =>
              p.won - h.won ||
              G(p.sets) - G(h.sets) ||
              G(p.points) - G(h.points) ||
              d.indexOf(h.player) - d.indexOf(p.player),
          ),
          i.push(...f.map((h) => u.find((p) => p.player === h.player))),
          r.every(C))
        ) {
          let h = (p) => new Set(f.map(p)).size < f.length;
          o.push({
            rows: f,
            decided: h((p) => p.won)
              ? h((p) => G(p.sets))
                ? h((p) => G(p.points))
                  ? null
                  : "points"
                : "sets"
              : "wins",
          });
        }
      } else i.push(...u.sort(l));
    let c = t.through;
    ((t.standings = i.map((u, d) => ({ ...u, place: d + 1, goesThrough: !e.players[u.player].outside && c-- > 0 }))),
      (t.smallTables = o),
      (t.final = n.every(C)));
  }
  function at(e, t) {
    let n = e.matches.find((o) => o.id === t.match);
    if (!n) return;
    let a = e.tables.find((o) => o.number === (t.table ?? n.table));
    if (
      (t.type === "point" && t.now && (n.server && (n.server = Jn(n.server, n.now ?? [0, 0], t.now)), (n.now = t.now)),
      t.type === "set" && t.sets)
    ) {
      if (n.server && n.now) {
        let o = nt(n.now[0] + n.now[1]) % 2 === 0 ? n.server : W(n.server);
        n.server = W(o);
      }
      ((n.sets = t.sets), (n.now = [0, 0]));
    }
    if (
      (t.type === "timeout over" && delete n.timeout,
      t.type === "called" && ((n.status = "called"), (n.table = t.table ?? n.table)),
      t.type === "started" &&
        a &&
        ((n.status = "playing"),
        (n.now = t.now),
        (n.table = a.number),
        (a.status = "playing"),
        (a.match = n.id),
        (a.next = a.next.filter((o) => o !== n.id))),
      t.type === "finished" && t.sets)
    ) {
      ((n.status = "finished"),
        (n.sets = t.sets),
        (n.winner = t.winner),
        (n.fresh = !0),
        delete n.now,
        delete n.server,
        delete n.timeout,
        a && a.match === n.id && ((a.status = "free"), (a.match = null)),
        e.progress.played++);
      let o = e.groups.find((i) => i.id === n.group);
      (o && he(e, o), me(e, n));
    }
  }
  function me(e, t) {
    let n = t.winner === t.a ? t.b : t.a;
    for (let a of e.matches)
      a.from?.forEach((o, i) => {
        let l = o === `winner of ${t.id}` ? t.winner : o === `loser of ${t.id}` ? n : null;
        l && (a[i ? "b" : "a"] = l);
      });
  }
  var Ut = (e) =>
      e
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim(),
    Pe = (e, t) => {
      let n = Ut(e);
      return Ut(t)
        .split(/\s+/)
        .every((a) => n.includes(a));
    },
    ie = (e, t) => e.matches.filter((n) => Z(n, t)),
    re = (e, t) => {
      for (let n of e.groups) {
        let a = n.standings.find((o) => o.player === t);
        if (a) return { g: n, r: a };
      }
      return null;
    };
  function Le(e, t) {
    let n = e.tables.find((a) => a.next.includes(t.id));
    return n ? n.next.indexOf(t.id) + (n.match ? 1 : 0) : null;
  }
  var O = (e) =>
      e
        .replace(/(^|[\s(])([aikosuvz]) /gi, "$1$2 ")
        .replace(/(^|[\s(])(stôl|stol[ue]|do|na|Muži|sety|výhra|prehra|o|z) (?=\d)/gi, "$1$2 ")
        .replace(/(\d\.?) (miesto|zápas|hráč|s\b)/g, "$1 $2")
        .replace(/(skupin[ae]) ([A-Z])/gi, "$1 $2")
        .replace(/(lay-|\d–)(?=[\do])/g, "$1⁠"),
    ot = (e, t, n, a) => (e === 1 ? t : e > 1 && e < 5 ? n : a),
    ee = {
      group: "zápas v skupine",
      r32: "šestnásťfinále",
      r16: "osemfinále",
      quarterfinal: "štvrťfinále",
      semifinal: "semifinále",
      third: "zápas o 3. miesto",
      final: "finále",
    },
    Ae = {
      group: "hrá v skupine",
      r32: "ide do šestnásťfinále",
      r16: "ide do osemfinále",
      quarterfinal: "ide do štvrťfinále",
      semifinal: "ide do semifinále",
      third: "hrá o 3. miesto",
      final: "ide do finále",
    },
    Ft = {
      ...Ae,
      group: "hráš v skupine",
      r32: "ideš do šestnásťfinále",
      r16: "ideš do osemfinále",
      quarterfinal: "ideš do štvrťfinále",
      semifinal: "ideš do semifinále",
      third: "hráš o 3. miesto",
      final: "ideš do finále",
    },
    m = {
      nav: { teraz: "Teraz", zapasy: "Zápasy", skupiny: "Skupiny", playoff: "Play-off", hraci: "Hráči" },
      live: "naživo",
      lost: "Bez spojenia, skúšame znova",
      lostFrom: (e) => `stav z ${e}`,
      table: "stôl",
      free: "voľný",
      out: "mimo prevádzky",
      next: "Nasleduje",
      called: "Vyhlásený",
      noNext: "Ďalší zápas tu zatiaľ nie je",
      vs: "–",
      sets: "sety",
      timeout: "oddychový čas",
      timeoutUsed: "Využitý oddychový čas",
      yellow: "žltá karta",
      red: "červená karta",
      serve: "podáva",
      setOver: "koniec setu",
      matchOver: "koniec zápasu",
      hasTimeout: "má oddychový čas",
      hasTimeoutMe: "Máš oddychový čas",
      paused: "má rozohraný zápas",
      pausedMe: "Máš rozohraný zápas",
      find: "Nájdi hráča",
      none: (e) => `Hráč s menom „${e}“ tu nie je. Skús len časť mena.`,
      clear: "Vymazať",
      tables: "Stoly",
      otherTables: "Ostatné stoly",
      tapHint: "Ťukni na hráča a postavíš sa na jeho koniec stola.",
      turn: "Z druhej strany",
      close: "Všetky stoly",
      follow: "Sledovať",
      unfollow: "Prestať sledovať",
      followNote: "Sledovaného hráča nájdeš hneď na stránke Teraz.",
      followed: "Sleduješ",
      card: "Celý deň",
      day: "Zápas po zápase",
      myTitle: "Môj turnaj",
      myHow: "Svoje zápasy tu uvidíš, keď na tomto zariadení otvoríš osobný odkaz z registrácie.",
      win: "výhra",
      loss: "prehra",
      walkover: "kontumácia",
      waiting: "čaká",
      playing: "hrá sa",
      unknown: "súper ešte nie je známy",
      noTable: "stôl ešte nie je určený",
      filters: { all: "Všetky", now: "Hrá sa", soon: "Čakajú", past: "Odohrané" },
      allDivs: "Všetky divízie",
      sections: { now: "Práve sa hrá", soon: "Nasleduje", past: "Odohrané" },
      noneHere: {
        now: "Práve sa nehrá žiadny taký zápas.",
        soon: "Žiadny taký zápas nečaká.",
        past: "Žiadny taký zápas ešte nie je odohraný.",
      },
      cols: ["zápasy", "výhry", "prehry", "sety", "body"],
      outside: "mimo postupu",
      withdrawn: "už nehrá",
      group: "Skupina",
      over: "Pod sieťou sa nepostupuje",
      overSoFar: "Pod sieťou sa zatiaľ nepostupuje",
      noLimit: "Z tejto skupiny sa ďalej nepostupuje.",
      level: "Rovnako výhier, rozhodli vzájomné zápasy",
      levelSoFar: "Rovnako výhier, zatiaľ rozhodujú vzájomné zápasy",
      decided: {
        wins: "Poradie určili výhry medzi nimi.",
        sets: "Poradie určili sety medzi nimi.",
        points: "Poradie určili body medzi nimi.",
      },
      decidedSoFar: {
        wins: "Poradie zatiaľ určujú výhry medzi nimi.",
        sets: "Poradie zatiaľ určujú sety medzi nimi.",
        points: "Poradie zatiaľ určujú body medzi nimi.",
      },
      groupMatches: "Zápasy skupiny",
      winner: "víťaz",
      winnerGoes: "kam ide víťaz",
      loserGoes: "kam ide porazený",
      thirdWho: "porazení zo semifinále",
      ended: "odohrané",
      soon: "ešte sa nehrá",
      noBracket: "Play-off ešte len bude",
      noBracketWhy: "Dvojice sa ukážu tu.",
      noBracketGroups: "Zo skupín postupujú",
      soFar: "zatiaľ",
      onlyGroup: "Táto divízia sa rozhodla v skupine.",
      winners: "Víťazi",
      failed: "Turnaj sa nepodarilo načítať",
      failedWhy: "Skontroluj pripojenie a skús to znova.",
      again: "Skúsiť znova",
      loading: "Načítavam turnaj",
      stillNot: "Stále sa to nedarí.",
      missing: "Taká stránka tu nie je",
      missingWhy: "Odkaz vedie na zápas, skupinu alebo hráča, ktorý v tomto turnaji nie je.",
      home: "Čo sa hrá teraz",
      play: (e) => (e ? `Hrá sa na ${e} ${ot(e, "stole", "stoloch", "stoloch")}` : "Práve sa nehrá"),
      notYet: "Turnaj sa ešte nezačal",
      finished: "Turnaj sa skončil",
      progress: (e, t) => `${e} z ${t} zápasov je odohraných`,
      present: (e, t) =>
        e === t
          ? `Prítomní hráči: ${e}. Každý z nich je v rozpise zápasov.`
          : `Prítomní hráči: ${e}, v rozpise zápasov: ${t}.`,
      legendServe: "kto podáva",
      legendT: "oddychový čas už využitý",
      toCome: "Zápasy play-off ešte pribudnú.",
      asText: "Turnaj ako text",
      callBar: "Ukázať stôl",
      go: (e) => `Choď k stolu ${e}`,
    },
    es = (e, t, n) => {
      let [a, o] = n === "a" ? D(t) : [...D(t)].reverse();
      return a === o ? null : `${a > o ? (e ? "vedieš" : "vedie") : e ? "prehrávaš" : "prehráva"} na sety ${a}:${o}`;
    },
    He = (e) => e[0].toUpperCase() + e.slice(1),
    De = (e, t) => e.divisions.find((n) => n.id === t.division).name,
    _e = (e, t) => (t.stage === "group" ? `skupina ${e.groups.find((n) => n.id === t.group)?.name}` : ee[t.stage]),
    le = (e, t) =>
      t.stage === "group" ? `Zápas v skupine ${e.groups.find((n) => n.id === t.group)?.name}` : He(ee[t.stage]),
    ts = (e) => (e.table ? `stôl ${e.table}` : m.noTable),
    Wt = { r32: "šestnásťfinále", r16: "osemfinále", quarterfinal: "štvrťfinále", semifinal: "semifinále" };
  function qe(e, t, n) {
    let a = t.from?.[n === "a" ? 0 : 1],
      o = a && e.matches.find((i) => a.endsWith(` ${i.id}`));
    return o ? (a.startsWith("winner") ? `víťaz ${Wt[o.stage]}` : `porazený zo ${Wt[o.stage]}`) : m.unknown;
  }
  function ge(e, t, n, a = !1) {
    let o = t[n],
      i = o ? e.players[o].name : He(m.unknown),
      l = t[n === "a" ? "b" : "a"],
      c = l ? e.players[l].name : null,
      u = c ? `Súper: ${c}.` : "Súper ešte nie je známy.",
      d = { match: t, side: n },
      r = a ? "" : `, ${e.divisions.find((v) => v.id === t.division).name}`,
      f = `${le(e, t)}${r}, ${ts(t)}.`;
    if (t.status === "called")
      return {
        ...d,
        h: a ? `${i.split(" ")[0]}, choď k stolu ${t.table}` : `${i} ide k stolu ${t.table}`,
        p: `${u} ${le(e, t)}${r}.`,
        urgent: 4,
      };
    if (t.status === "playing") {
      let v =
        t.timeout?.by === n
          ? a
            ? m.hasTimeoutMe
            : m.hasTimeout
          : (es(a, t, n) ?? (t.timeout ? (a ? m.pausedMe : m.paused) : null));
      return {
        ...d,
        h: a ? (v ? He(v) : "Práve hráš") : `${i} ${v ?? "práve hrá"}`,
        p: a ? `${u} ${le(e, t)}.` : f,
        urgent: 3,
      };
    }
    if (t.status === "walkover")
      return { ...d, h: `${i}: ${t.winner === o ? "výhra" : "prehra"} kontumáciou`, p: `${u} ${le(e, t)}.`, urgent: 0 };
    if (t.status === "finished") {
      let [v, y] = n === "a" ? D(t) : [...D(t)].reverse(),
        g = v > y,
        b = e.matches.find((x) => x !== t && !C(x) && Z(x, o) && x.stage !== "group"),
        k = t.stage === "final" ? (g ? 1 : 2) : t.stage === "third" ? (g ? 3 : 4) : 0,
        $ = b && b[Z(b, o) === "a" ? "b" : "a"],
        w = $ ? ` Ďalší súper: ${e.players[$].name}.` : "",
        S = b ? `, ${(a ? Ft : Ae)[b.stage]}` : "";
      return {
        ...d,
        h: `${a ? (g ? "Výhra" : "Prehra") : `${i}: ${g ? "výhra" : "prehra"}`} ${v}:${y}${S}`,
        p: w
          ? `${le(e, t)} je ${t.stage === "group" || t.stage === "third" ? "odohraný" : "odohrané"}.${w}`
          : `${k ? `${k}. miesto. ` : ""}${u} ${le(e, t)}${r}.`,
        urgent: 2,
      };
    }
    let h = !!o && !ie(e, o).some((v) => C(v) || v.status === "playing"),
      p = Le(e, t),
      _ = t.table
        ? p
          ? ` Pred týmto zápasom ${ot(p, "je", "sú", "je")} na stole ešte ${p} ${ot(p, "zápas", "zápasy", "zápasov")}.`
          : p === 0
            ? " Je to najbližší zápas na tomto stole."
            : ""
        : "";
    return {
      ...d,
      h: a
        ? t.table
          ? `Tvoj ${h ? "prvý" : "ďalší"} zápas bude na stole ${t.table}`
          : `${He(Ft[t.stage])}`
        : `${i} ${t.stage === "group" ? "čaká na zápas" : Ae[t.stage]}`,
      p: `${u} ${f}${_}`,
      urgent: 1,
    };
  }
  function it(e, t, n, a) {
    if (t.status !== "called" && t.status !== "playing" && !t.fresh) return [];
    let o = { ...t, status: "playing", now: [0, 0], winner: void 0, timeout: void 0 },
      [i, l] = [
        [11, 0],
        [0, 11],
      ],
      c = ["a", "b"].map((d) => {
        let r = { ...t, status: "finished", now: void 0, sets: d === "a" ? [i, l, i] : [l, i, l], winner: t[d] },
          f = { ...e, matches: e.matches.map((h) => (h.id === t.id ? r : { ...h })) };
        return (me(f, r), { dd: f, end: r });
      }),
      u = n.flatMap((d) => {
        let r = !!t[d] && t[d] === a;
        return [
          ...[
            {},
            { sets: [i] },
            { sets: [l] },
            { timeout: { by: "a", secondsLeft: 9 } },
            { timeout: { by: "b", secondsLeft: 9 } },
          ].map((f) => ge(e, { ...o, sets: [], ...f }, d, r)),
          ...c.map((f) => ge(f.dd, f.end, d, r)),
        ];
      });
    return u.filter((d, r) => u.findIndex((f) => f.h === d.h && f.p === d.p) === r);
  }
  function K(e, t, n = !1) {
    let a = e.players[t],
      o = ie(e, t),
      i = e.divisions.find((y) => y.id === a.division),
      l = (y) => ge(e, y, Z(y, t), n),
      c = o.find((y) => y.status === "playing") ?? o.find((y) => y.status === "called");
    if (c) return l(c);
    let u = { match: null, side: "a", urgent: 0 },
      d = i.places ? i.places.indexOf(t) + 1 : 0;
    if (i.stage === "completed" && d) {
      let y = o.filter((g) => g.stage === "final" || g.stage === "third").at(-1);
      return {
        h: n ? `${d}. miesto je tvoje` : `${a.name}: ${d}. miesto`,
        p: `Divízia ${i.name} sa skončila.`,
        match: y ?? null,
        side: y ? Z(y, t) : "a",
        urgent: 0,
      };
    }
    let r = o.find((y) => y.fresh);
    if (r) return l(r);
    if (a.withdrawn) return { ...u, h: `${a.name} už v turnaji nehrá`, p: `Divízia ${i.name}.` };
    let f = o.filter((y) => y.status === "waiting").sort((y, g) => (Le(e, y) ?? 99) - (Le(e, g) ?? 99))[0];
    if (f) return l(f);
    let h = re(e, t);
    if (!h) return { ...u, h: a.name, p: i.name };
    let p = `${h.r.place}. miesto v skupine ${h.g.name}`,
      _ = n ? "" : `${a.name} `;
    if (h.r.goesThrough && i.stage === "groups")
      return { ...u, h: n ? "Postupuješ zo skupiny" : `${_}postupuje zo skupiny`, p: `${p}. Play-off ešte len bude.` };
    if (i.stage === "completed" && !h.g.through)
      return { ...u, h: `${a.name}: ${h.r.place}. miesto`, p: `Divízia ${i.name} sa skončila.` };
    let v = o.filter((y) => y.stage !== "group").at(-1);
    return v?.stage === "third"
      ? { ...u, h: n ? "4. miesto je tvoje" : `${a.name}: 4. miesto`, p: `Divízia ${i.name}.` }
      : v
        ? { ...u, h: n ? "Tvoj turnaj sa skončil" : `${a.name}: turnaj sa skončil`, p: `Naposledy: ${ee[v.stage]}.` }
        : {
            ...u,
            h: n ? "Tvoje zápasy sú odohrané" : `${a.name} má odohrané`,
            p: `${p}, ${a.outside ? m.outside : "bez postupu"}.`,
          };
  }
  function It(e, t, n) {
    let a = re(e, t);
    if (!a) return null;
    let o = e.players[t];
    if (a.g.standings.every((l) => !l.played)) return { g: a.g, text: `Skupina ${a.g.name}, zatiaľ bez zápasov` };
    let i = o.outside
      ? m.outside
      : a.g.through
        ? a.g.final
          ? a.r.goesThrough
            ? "postup do play-off"
            : o.withdrawn
              ? m.withdrawn
              : "bez postupu"
          : a.r.goesThrough
            ? `${a.g.final ? "" : "zatiaľ "}${n ? "postupuješ" : "postupuje"}`
            : o.withdrawn
              ? m.withdrawn
              : `${a.g.final ? "" : "zatiaľ "}${n ? "nepostupuješ" : "nepostupuje"}`
        : "";
    return { g: a.g, text: `Skupina ${a.g.name}: ${a.r.place}. miesto${i ? `, ${i}` : ""}` };
  }
  function Gt(e, t) {
    let n = K(e, t),
      a = n.match,
      o = e.players[t],
      i = e.divisions.find((d) => d.id === o.division),
      l = re(e, t),
      c = (i.places?.indexOf(t) ?? -1) + 1;
    return `${
      o.withdrawn
        ? m.withdrawn
        : a?.status === "playing"
          ? `${m.playing}, stôl ${a.table}`
          : a?.status === "called"
            ? `${m.called.toLowerCase()}, stôl ${a.table}`
            : c
              ? `${c}. miesto`
              : (() => {
                  let d = ie(e, t).find((r) => r.stage !== "group" && !C(r));
                  return d
                    ? Ae[d.stage]
                    : l && l.g.standings.some((r) => r.played)
                      ? `${l.r.place}. miesto, skupina ${l.g.name}`
                      : l
                        ? `skupina ${l.g.name}`
                        : "";
                })()
    }, ${i.name}`;
  }
  function Zt(e) {
    let t = (i) => (i ? e.players[i].name : "?"),
      n = e.matches.filter((i) => i.status === "playing"),
      a = e.divisions.filter((i) => i.places),
      o = e.divisions.filter((i) => i.stage === "groups");
    return `${e.tournament.name} je jednodňový turnaj v stolnom tenise. Koná sa ${e.tournament.date.split("-").reverse().map(Number).join(". ")}, miesto: ${e.tournament.venue}. Prítomní hráči: ${e.progress.present}, divízie: ${e.divisions.map((i) => i.name).join(", ")}. Hrá sa na dva víťazné sety, set do 11 bodov s rozdielom dvoch. Odohrané zápasy: ${e.progress.played} z ${e.progress.total}. ${n.length ? `Práve sa hrá: ${n.map((i) => `stôl ${i.table}, ${t(i.a)} a ${t(i.b)}, sety ${D(i).join(":")}`).join("; ")}. ` : ""}${a.map((i) => `Divízia ${i.name} sa skončila: 1. ${t(i.places[0])}, 2. ${t(i.places[1])}, 3. ${t(i.places[2])}. `).join("")}${o.length ? `Skupiny sa ešte hrajú, divízia ${o.map((i) => i.name).join(" a ")}, play-off tu ešte len bude.` : ""}`;
  }
  var R = () => typeof matchMedia > "u" || matchMedia("(prefers-reduced-motion: reduce)").matches,
    ye = "cubic-bezier(.22,.8,.24,1)",
    Y = "cubic-bezier(.5,0,.12,1)",
    lt = null,
    Kt = (e, t) => {
      lt = e ? { r: e.getBoundingClientRect(), near: t } : null;
    },
    Be = null;
  function Yt(e, t) {
    let n = document.querySelector(".stage .top"),
      a = document.querySelector(".stage");
    if (!n || !a || R()) return;
    let o = a.getBoundingClientRect();
    ((Be = { id: e, near: t, x: o.left + o.width / 2, y: o.top + o.height / 2, w: n.offsetWidth, l: n.offsetHeight }),
      setTimeout(() => {
        Be = null;
      }, 400));
  }
  function Xt(e, t) {
    let n = T(null);
    return (
      B(() => {
        let a = n.current,
          o = lt;
        if (((lt = null), !a || R())) return;
        let i = a.parentElement.getBoundingClientRect(),
          { w: l, l: c } = t(),
          u = getComputedStyle(a).getPropertyValue("--tilt").trim() || "50deg",
          d = i.left + i.width / 2,
          r = i.bottom - parseFloat(getComputedStyle(a).bottom),
          f = o ? 950 : 800,
          h = (_, v, y, g, b) => ({
            transform: `translate(${_}px,${v}px) rotateX(${y}) translateY(-50%) rotate(${g}deg) scale(${b}) translateY(50%)`,
          }),
          p = (_) => [...(a.closest(".stage") ?? a).querySelectorAll(_)];
        if (o) {
          let _ = Math.sqrt((o.r.width / c) * (o.r.height / l)),
            v = o.near === "a" ? 1 : -1;
          (a.animate(
            [
              h(o.r.left + o.r.width / 2 - d, o.r.top + o.r.height / 2 - r + c / 2, "0deg", v * 90, _),
              h(0, 0, u, 0, 1),
            ],
            { duration: f, easing: Y },
          ),
            p(".near .up, .far .up").forEach((g) => {
              if (g.classList.contains("by")) {
                g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: f - 130, fill: "backwards" });
                return;
              }
              let b = !!g.closest(".near"),
                k = g.classList.contains("nm"),
                $ = (b ? 1 : -1) * v * l * (k ? 0.25 : -0.12),
                w = k ? (b ? -1 : 1) * c * 0.17 : 0;
              g.animate(
                [
                  { rotate: `${-v * 90}deg`, translate: `${$}px ${w}px`, scale: k ? ".84" : ".8" },
                  { rotate: "0deg", translate: "0 0", scale: "1" },
                ],
                { duration: f, easing: Y },
              );
            }));
          let y = `translateZ(${l * 0.04}px)`;
          p(".ball > i").forEach((g) =>
            g.animate(
              [
                { rotate: `${-v * 90}deg`, transform: `${y} rotateX(0deg)` },
                { rotate: "0deg", transform: `${y} rotateX(-${u})` },
              ],
              { duration: f, easing: Y },
            ),
          );
        } else a.animate([{ scale: ".42" }, { scale: "1" }], { duration: f, easing: Y });
        (p(".plate, .sets").forEach((_) =>
          _.animate(
            [
              { translate: "0 -18px", opacity: 0 },
              { translate: "0 0", opacity: 1 },
            ],
            { duration: 220, delay: f - 130, easing: ye, fill: "backwards" },
          ),
        ),
          p(".laid").forEach((_) =>
            _.animate(
              [
                { transform: "translateZ(130px) rotate(-9deg)", opacity: 0 },
                { transform: "translateZ(105px) rotate(-8deg)", opacity: 1, offset: 0.3 },
                { transform: "translateZ(0) rotate(1.5deg)", offset: 0.75, easing: ye },
                { transform: "translateZ(7px) rotate(.5deg)", offset: 0.87 },
                { transform: "translateZ(0)" },
              ],
              { duration: 620, delay: f - 80, easing: "cubic-bezier(.6,0,.9,.5)", fill: "backwards" },
            ),
          ));
      }, [e]),
      n
    );
  }
  function Jt(e) {
    let t = T(null);
    return (
      B(() => {
        let n = t.current,
          a = Be;
        !n ||
          !a ||
          a.id !== e ||
          ((Be = null),
          requestAnimationFrame(() => {
            let o = n.getBoundingClientRect(),
              i = a.near === "a" ? 1 : -1,
              l = n.closest("li");
            l.style.zIndex = "9";
            let c = Math.sqrt((a.l / o.width) * (a.w / o.height)),
              u = a.x - o.left - o.width / 2,
              d = a.y - o.top - o.height / 2,
              r = { duration: 800, easing: Y },
              f = [...n.querySelectorAll(".nm,.pts")].map((h) => {
                let p = h.closest(".half"),
                  _ = p.getBoundingClientRect(),
                  v = h.getBoundingClientRect(),
                  y = p.classList.contains(a.near),
                  g = h.classList.contains("nm");
                return {
                  e: h,
                  x: _.left + _.width / 2 - v.left - v.width / 2 + (y ? -1 : 1) * i * _.width * (g ? 0.24 : -0.12),
                  y: _.top + _.height / 2 - v.top - v.height / 2,
                };
              });
            (n
              .animate(
                [
                  { transform: `translate(${u}px,${d}px) rotateX(46deg) rotate(${-i * 90}deg) scale(${c})` },
                  { transform: "translate(0,0) rotateX(0deg) rotate(0deg) scale(1)" },
                ],
                r,
              )
              .finished.then(
                () => {
                  l.style.zIndex = "";
                },
                () => {},
              ),
              n.querySelectorAll(".ball").forEach((h) =>
                h.animate(
                  [
                    { rotate: `${i * 90}deg`, scale: "1 1.44" },
                    { rotate: "0deg", scale: "1 1" },
                  ],
                  r,
                ),
              ),
              f.forEach((h) =>
                h.e.animate(
                  [
                    { rotate: `${i * 90}deg`, translate: `${h.x}px ${h.y}px`, scale: ".7" },
                    ...(h.e.matches(".pts")
                      ? [{ rotate: `${i * 36}deg`, translate: `${h.x}px ${h.y * 0.7}px`, scale: ".8", offset: 0.6 }]
                      : []),
                    { rotate: "0deg", translate: "0 0", scale: "1" },
                  ],
                  r,
                ),
              ));
          }));
      }, [e]),
      t
    );
  }
  var rt = null;
  function Qt(e) {
    if (!e || R()) return;
    let t = getComputedStyle(e),
      n = parseFloat(t.getPropertyValue("--tilt")) || 50,
      a = e.offsetHeight,
      o = e.offsetWidth,
      i = rt;
    rt = null;
    let l = i && i.top === e && i.on.playState === "running" ? (i.on.effect.getComputedTiming().progress ?? 1) : 1,
      c = l === 1 && e.getAnimations().some((w) => w.playState === "running"),
      u = new DOMMatrix().rotate(n, 0, 0),
      d = c ? new DOMMatrix(t.transform) : u,
      r = c ? (Math.atan2(Math.sign(d.m12) * Math.hypot(d.m12, d.m13), d.m11) * 180) / Math.PI : 0,
      f = c && t.scale !== "none" ? parseFloat(t.scale) : 1,
      h = i && l < 1 ? i.from * (1 - l) : 0,
      p = h > 0 || r > 0 ? h - 180 : h + 180;
    e.getAnimations().forEach((w) => w.cancel());
    let _ = Math.max(320, (850 * Math.abs(p)) / 180),
      v = { duration: _, easing: Y },
      y = Array.from({ length: 13 }, (w, S) => 1 - S / 12),
      g = (w) => Math.abs(Math.sin((w * Math.PI) / 180));
    ((rt = {
      on: e.animate(
        [
          { transform: `${d} translateY(-50%) rotate(${p}deg) translateY(50%)` },
          { transform: `${u} translateY(-50%) rotate(0deg) translateY(50%)` },
        ],
        v,
      ),
      from: p,
      top: e,
    }),
      e.animate(
        y.map((w) => ({ scale: String((1 + (f - 1) * w) * (1 - 0.16 * g(p * w))) })),
        v,
      ));
    let k = { duration: 200, delay: _ - 130, easing: ye, fill: "backwards" };
    e.closest(".stage")
      .querySelectorAll(".plate, .sets")
      .forEach((w) => {
        (w.getAnimations().forEach((S) => S.cancel()),
          w.animate(
            [
              { opacity: 0, translate: "0 -12px" },
              { opacity: 1, translate: "0 0" },
            ],
            k,
          ));
      });
    let $ = (w) => (p + r) * w;
    (e.querySelectorAll(".up").forEach((w) => {
      if (w.classList.contains("by")) {
        w.animate([{ opacity: 0 }, { opacity: 1 }], k);
        return;
      }
      let S = w.closest(".near") ? 1 : -1,
        x = w.classList.contains("num") ? 0.28 : w.classList.contains("long") ? 0.48 : 0.38,
        z = w.classList.contains("nm"),
        A = r / 90,
        V = S * A * o * (z ? 0.25 : -0.12),
        F = z ? -S * a * 0.17 * Math.abs(A) : 0,
        N = 1 - Math.abs(A) * (z ? 0.16 : 0.2);
      w.animate(
        y.map((L) => {
          let ue = c ? 1 - L : 1,
            Ie = g($(L));
          return {
            rotate: `${-$(L)}deg`,
            translate: `${V * L}px ${F * L - S * a * 0.1 * Ie * ue}px`,
            scale: String(c ? N * L + (1 - x * Ie) * ue : 1 - x * Ie),
          };
        }),
        v,
      );
    }),
      e.querySelectorAll(".ball").forEach((w) => {
        ([w, w.firstElementChild].forEach((z) => z.getAnimations().forEach((A) => A.cancel())),
          w.animate([{ translate: `${(-0.7 * o * Math.abs(p)) / 180}px 0` }, { translate: "0 0" }], v));
        let S = `translateZ(${o * 0.04}px)`,
          x = (Math.acos(Math.min(1, Math.max(0, d.m33))) * 180) / Math.PI;
        w.firstElementChild.animate(
          y.map((z) => ({ rotate: `${-$(z)}deg`, transform: `${S} rotateX(${-(x * z + n * (1 - z))}deg)` })),
          v,
        );
      }));
  }
  function ct(e, t, n = "") {
    let a = T(null),
      o = T(e),
      i = T(n);
    return (
      B(() => {
        let l = a.current,
          c = o.current;
        o.current = e;
        let u = i.current === n;
        if (((i.current = n), !u || !l || !e || !c || c === e || R())) return;
        let d = l.parentElement,
          r = e === "a" || e === "near" ? 1 : -1;
        if (t === "x") {
          let f = r * d.clientWidth * 0.26;
          l.animate(
            [
              { translate: `${f}px 0`, scale: "1" },
              { translate: `${f * 0.45}px -26px`, scale: "1.35", easing: "ease-in" },
              { translate: "0 0", scale: "1" },
            ],
            { duration: 620, easing: "ease-out" },
          );
        } else {
          let f = -r * d.clientHeight * 0.3;
          l.animate(
            [
              { translate: `0 ${f}px 0` },
              { translate: `0 ${f * 0.5}px 90px`, easing: "ease-in" },
              { translate: "0 0 0" },
            ],
            { duration: 700, easing: "ease-out" },
          );
        }
      }, [e]),
      a
    );
  }
  function Oe(e, t = "") {
    let n = T(null),
      a = T(e),
      o = T(t);
    return (
      B(() => {
        let i = a.current;
        a.current = e;
        let l = o.current === t;
        o.current = t;
        let c = n.current;
        !l ||
          !c ||
          i === void 0 ||
          e === void 0 ||
          e <= i ||
          R() ||
          (c.animate([{ scale: "1.5", opacity: 0.2 }, { scale: ".94", opacity: 1, offset: 0.6 }, { scale: "1" }], {
            duration: 380,
            easing: ye,
          }),
          c
            .closest(".half")
            ?.querySelector(".hit")
            ?.animate([{ opacity: 0.45 }, { opacity: 0 }], { duration: 700, easing: "ease-out" }));
      }, [e]),
      n
    );
  }
  function Re(e, t = "") {
    let n = T(null),
      a = T(e),
      o = T(t);
    return (
      B(() => {
        let i = a.current;
        a.current = e;
        let l = o.current === t;
        if (((o.current = t), !l || !n.current || !e || i || R())) return;
        let c = n.current.parentElement.classList.contains("you");
        (n.current.animate(
          [
            { transform: "none", opacity: 1 },
            { transform: "var(--gone)", opacity: 1 },
          ],
          { duration: 800, easing: Y },
        ),
          c ||
            n.current.parentElement.querySelectorAll(".nm,.num b").forEach((u) => {
              let d = u.matches(".nm") ? 0.53 : 0.34;
              u.animate(
                [
                  { color: "#fff" },
                  { color: "#fff", offset: d },
                  { color: "#0d2019", offset: d + 0.03 },
                  { color: "#0d2019" },
                ],
                { duration: 800 },
              );
            }));
      }, [e]),
      n
    );
  }
  function pt(e, t) {
    let n = T(null),
      a = T(e),
      o = T(t),
      i = T(null);
    return (
      B(() => {
        let l = a.current,
          c = o.current === t;
        ((a.current = e), (o.current = t));
        let u = n.current,
          d = i.current;
        if (((i.current = null), !u || !c || l === e || R() || u.matches(".lost,.idle"))) return;
        let r =
            d && d.on[0].playState === "running"
              ? d.from + (d.to - d.from) * (d.on[0].effect.getComputedTiming().progress ?? 1)
              : l
                ? 1
                : 0,
          f = e ? 1 : 0;
        if ((d?.on.forEach((y) => y.cancel()), r === f)) return;
        let h = u.classList.contains("near"),
          p = (y) => ({ transform: `translateY(${(h ? 1 : -1) * (1 - y) * 101}%)` }),
          _ = { duration: Math.max(200, 750 * Math.abs(f - r)), easing: Y },
          v = [u.querySelector(".paint").animate([p(r), p(f)], _)];
        (u.closest(".stale") ||
          u.querySelectorAll(".nm,.num").forEach((y) => {
            let g = (y.offsetTop + y.offsetHeight / 2) / u.offsetHeight,
              b = h ? 1 - g : g,
              k = (b - r) / (f - r);
            if (k <= 0) return;
            let [$, w] = e ? ["#fff", "#0d2019"] : ["#0d2019", "#fff"];
            v.push(
              (y.querySelector("b") ?? y).animate(
                [
                  { color: $ },
                  { color: $, offset: Math.min(k, 0.97) },
                  { color: w, offset: Math.min(k + 0.03, 1) },
                  { color: w },
                ],
                _,
              ),
            );
          }),
          (i.current = { on: v, from: r, to: f }));
      }, [e, t]),
      n
    );
  }
  function en(e) {
    let t = T(null),
      n = T(null),
      a = T(null);
    return (
      B(() => {
        let o = e ? t.current : n.current,
          i = a.current;
        if (((a.current = null), !o)) return;
        let l = o.closest(".stage"),
          c = l.closest(".front").getBoundingClientRect(),
          u = l.getBoundingClientRect(),
          d = l.querySelector(".top"),
          r = o.getBoundingClientRect(),
          f = {
            x: r.left + r.width / 2 - c.left,
            y: r.top + r.height / 2 - c.top,
            w: r.width,
            table: d.offsetWidth,
            mid: u.left + u.width / 2 - c.left,
            foot: u.bottom - c.top,
          };
        if (e) {
          a.current = f;
          return;
        }
        if (!i || R()) return;
        l.querySelector(".space").animate(
          [
            { transform: `translate(${i.mid - f.mid}px,${i.foot - f.foot}px) scale(${i.table / f.table})` },
            { transform: "none" },
          ],
          { duration: 700, easing: Y },
        );
        let h = i.x - f.x,
          p = i.y - f.y,
          _ = i.w / f.w;
        (o.animate(
          [
            { transform: `translate(${h}px,${p}px) perspective(500px) rotateX(48deg) scale(${_})` },
            {
              transform: `translate(${h * 0.98}px,${p * 0.9}px) perspective(500px) rotateX(40deg) scale(${_ * 0.9})`,
              offset: 0.15,
            },
            { transform: "translate(0,0) perspective(500px) rotateX(0deg) scale(1)" },
          ],
          { duration: 850, easing: Y },
        ),
          l
            .querySelectorAll(".num b, .sets")
            .forEach((v) =>
              v.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: 480, fill: "backwards" }),
            ));
      }),
      { laid: t, aside: n }
    );
  }
  function tn(e) {
    let t = T(null),
      n = T(e);
    return (
      B(() => {
        let a = n.current;
        ((n.current = e),
          !(a || !e || !t.current || R()) &&
            (t.current.animate(
              [
                { transform: "translateX(40px)", opacity: 0 },
                { transform: "none", opacity: 1 },
              ],
              { duration: 420, delay: 1500, easing: ye, fill: "backwards" },
            ),
            t.current.closest(".half")?.animate([{ boxShadow: "none" }, { boxShadow: "none" }], { duration: 1500 })));
      }, [e]),
      t
    );
  }
  var ns = Symbol.for("pv"),
    ss = 0;
  function s(e, t, n, a, o, i) {
    t || (t = {});
    var l,
      c,
      u = t;
    if ("ref" in u && typeof e != "function") for (c in ((u = {}), t)) c == "ref" ? (l = t[c]) : (u[c] = t[c]);
    var d = {
      type: e,
      props: u,
      key: n,
      ref: l,
      __k: null,
      __: null,
      __b: 0,
      __e: null,
      __c: null,
      constructor: ns,
      __v: --ss,
      __i: -1,
      __u: 0,
    };
    return ((o || i) && ((d.__source = o), (d.__self = i)), M.vnode && M.vnode(d), d);
  }
  var E = (e, t) => (t ? e.d.players[t].name : ""),
    q = (e, t) => !!t && (t === e.me || e.follow.includes(t)),
    P = (...e) => e.filter(Boolean).join(" "),
    ce = (e) => e[0].toUpperCase() + e.slice(1),
    dt = (e) => O(e).replace("choď k", "choď  k");
  function pe({ v: e, m: t, s: n, link: a, name: o = !0 }) {
    let i = t[n],
      l = n === "a" ? 0 : 1,
      c = C(t) && t.winner !== i,
      u = t.status === "playing",
      d = Oe(t.now?.[l]),
      r = Re(c),
      f = tn(i),
      h = s(j, {
        children: [
          s("i", { class: "fill", ref: r, children: s("i", { class: "paint" }) }),
          s("i", { class: "hit" }),
          o && s("span", { class: "nm", ref: f, children: i ? E(e, i) : s("em", { children: qe(e.d, t, n) }) }),
          u &&
            t.now &&
            s("span", { class: "pts", children: [s("b", { ref: d, children: t.now[l] }), s(ln, { m: t, s: n })] }),
        ],
      }),
      p = P("half", n, c && "lost", q(e, i) && "you", !u && !C(t) && "idle");
    return a
      ? s("a", { class: p, href: a, onClick: (_) => Kt(_.currentTarget.closest(".surf"), n), children: h })
      : s("div", { class: p, children: h });
  }
  function ln({ m: e, s: t }) {
    let n = e.timeout?.by === t;
    return s("span", {
      class: "marks",
      children: [
        e.cards
          ?.filter((a) => a.player === t)
          .map((a) =>
            s("i", { class: `card ${a.colour}`, role: "img", "aria-label": m[a.colour], title: m[a.colour] }),
          ),
        n
          ? s("span", {
              class: "tcard run",
              children: [
                s("i", { children: "T" }),
                s("span", { class: "sr", children: [m.timeout, " "] }),
                e.timeout.secondsLeft,
                " s",
              ],
            })
          : e.timeoutUsed?.includes(t) &&
            s("span", {
              class: "tcard",
              role: "img",
              "aria-label": m.timeoutUsed,
              title: m.timeoutUsed,
              children: s("i", { children: "T" }),
            }),
      ],
    });
  }
  var cn = ({ m: e }) =>
    e.status === "playing" || e.status === "finished"
      ? s("span", { class: "net", children: [s("span", { class: "sr", children: [m.sets, " "] }), D(e).join(":")] })
      : e.status === "walkover"
        ? s("span", { class: "net wo", children: m.walkover })
        : s("span", { class: "net bare" });
  function pn({ m: e }) {
    let t = ae(e),
      n = ct(t ?? "", "x");
    return t ? s("i", { class: `ball ${t}`, ref: n }) : null;
  }
  function be({ v: e, m: t, meta: n = !0, tag: a }) {
    let o =
      t.status === "playing"
        ? m.playing
        : t.status === "called"
          ? m.called.toLowerCase()
          : t.status === "waiting"
            ? m.waiting
            : "";
    return s("div", {
      class: P("mini", t.status, t.fresh && "fresh", (q(e, t.a) || q(e, t.b)) && "mine"),
      children: [
        s("a", {
          class: "surf",
          href: `#zapas/${t.id}`,
          children: [
            s(pe, { v: e, m: t, s: "a" }),
            s(pe, { v: e, m: t, s: "b" }),
            s(cn, { m: t }),
            s(pn, { m: t }),
            C(t) && s("span", { class: "sr", children: [", ", m.winner, " ", E(e, t.winner)] }),
          ],
        }),
        s("p", {
          class: "foot",
          children: [
            a && s("b", { children: [a, " "] }),
            t.status === "finished"
              ? s("span", { children: t.sets.map((i) => i.join(":")).join("  ") })
              : o && s("span", { class: `is ${t.status}`, children: o }),
            n &&
              s("span", {
                children: O([t.table && `${m.table} ${t.table}`, De(e.d, t), _e(e.d, t)].filter(Boolean).join(", ")),
              }),
          ],
        }),
      ],
    });
  }
  function as({ v: e, t }) {
    let n = t.match ? e.d.matches.find((l) => l.id === t.match) : null,
      a = e.d.matches.find((l) => l.id === t.next[0]),
      o = Jt(n?.id ?? a?.id),
      i = s("span", { class: "plate", children: [s("span", { class: "sr", children: [m.table, " "] }), t.number] });
    return t.status === "out of service"
      ? s("li", {
          class: "tile out",
          children: [
            i,
            s("div", { class: "folded", children: [s("i", {}), s("i", {}), s("span", { children: m.out })] }),
          ],
        })
      : n
        ? s("li", {
            class: "tile live",
            children: [
              i,
              s("div", {
                class: "surf",
                ref: o,
                children: [
                  s(pe, { v: e, m: n, s: "a", link: `#zapas/${n.id}/a` }),
                  s(pe, { v: e, m: n, s: "b", link: `#zapas/${n.id}/b` }),
                  s(cn, { m: n }),
                  s(pn, { m: n }),
                  n.timeout && s("i", { class: "drain", style: { "--left": n.timeout.secondsLeft / 60 } }),
                ],
              }),
              s("p", {
                class: "foot",
                children: [
                  s("span", { class: "of", children: O(`${De(e.d, n)}, ${_e(e.d, n)}`) }),
                  n.timeout
                    ? s("b", { children: [ce(m.timeout), ": ", E(e, n[n.timeout.by])] })
                    : a
                      ? s(j, {
                          children: [
                            a.status === "called"
                              ? s("b", { class: "is called", children: [m.called, ": "] })
                              : `${m.next}: `,
                            E(e, a.a),
                            " ",
                            m.vs,
                            " ",
                            E(e, a.b),
                          ],
                        })
                      : m.noNext,
                ],
              }),
            ],
          })
        : s("li", {
            class: P("tile free", a?.status === "called" && "called", !a && !e.tall.has(t.number) && "low"),
            children: [
              i,
              s("div", {
                class: "surf",
                ref: o,
                children: [
                  a
                    ? s(j, {
                        children: [
                          s(pe, { v: e, m: a, s: "a", link: `#zapas/${a.id}/a` }),
                          s(pe, { v: e, m: a, s: "b", link: `#zapas/${a.id}/b` }),
                        ],
                      })
                    : null,
                  s("span", { class: "net bare" }),
                  s("span", { class: "state", children: m.free }),
                ],
              }),
              s("p", {
                class: "foot",
                children: [
                  a &&
                    (a.status === "called"
                      ? s("b", { class: "is called", children: [m.called, " zápas"] })
                      : `${m.next}:`),
                  " ",
                  a && s("span", { children: O(`${De(e.d, a)}, ${_e(e.d, a)}`) }),
                  !a && m.noNext,
                ],
              }),
            ],
          });
  }
  var ft = () =>
      s("p", {
        class: "legend",
        children: [
          s("span", { children: [s("i", { class: "ball" }), " ", m.legendServe] }),
          s("span", { children: [s("span", { class: "tcard", children: s("i", { children: "T" }) }), " ", m.legendT] }),
        ],
      }),
    ut = ({ v: e, without: t, last: n, title: a }) =>
      s("section", {
        class: "hall",
        "aria-label": a,
        children: [
          s("h2", { children: a }),
          s("p", { class: "hint", children: m.tapHint }),
          s("ul", {
            children: e.d.tables
              .filter((o) => o.number !== t)
              .sort((o, i) => +(o.number === n) - +(i.number === n))
              .map((o) => s(as, { v: e, t: o }, o.number)),
          }),
          e.d.tables.some((o) => o.match) && s(ft, {}),
        ],
      });
  function un({ v: e, m: t, near: n }) {
    let a = T(null),
      o = W(n),
      i = t.status === "playing",
      l = t.status === "called",
      c = C(t),
      u = `${t.id}`,
      d = Xt(u, () => {
        let x = a.current.querySelector(".top");
        return { w: x.offsetWidth, l: x.offsetHeight };
      }),
      r = T({ m: t.id, near: n });
    B(() => {
      let x = r.current;
      ((r.current = { m: t.id, near: n }), x.m === t.id && x.near !== n && Qt(d.current));
    }, [t.id, n]);
    let f = (x) => (x === "a" ? 0 : 1),
      h = D(t),
      p = ae(t),
      _ = Oe(t.now?.[f(n)], t.id + n),
      v = Oe(t.now?.[f(o)], t.id + n),
      y = ct(p ? (p === n ? "near" : "far") : "", "y", t.id + n),
      g = en(l),
      b = T("");
    l && (b.current = t.id);
    let k = !l && b.current === t.id,
      $ = { [n]: Re(c && t.winner !== t[n], t.id + n), [o]: Re(c && t.winner !== t[o], t.id + n) },
      w = { [n]: pt(q(e, t[n]), t.id + n), [o]: pt(q(e, t[o]), t.id + n) },
      S = (x, z) =>
        s(
          "div",
          {
            ref: w[x],
            class: P("half", z, q(e, t[x]) && "you", c && t.winner !== t[x] && "lost", !i && !c && !l && "idle"),
            children: [
              s("i", { class: "fill", ref: $[x], children: s("i", { class: "paint" }) }),
              s("i", { class: "hit" }),
              (i || c) &&
                s("span", {
                  class: "num up",
                  children: s("b", {
                    ref: z === "near" ? _ : v,
                    children: i ? t.now[f(x)] : t.status === "walkover" ? "" : h[f(x)],
                  }),
                }),
              i && s("span", { class: "up by", children: s(ln, { m: t, s: x }) }),
              s("span", {
                class: P("nm up", (i || c) && E(e, t[x]).length > 17 && "long"),
                children: t[x] ? E(e, t[x]) : qe(e.d, t, x),
              }),
              l &&
                z === "near" &&
                s("span", { class: "laid", ref: g.laid, children: [s("small", { children: m.table }), t.table] }),
            ],
          },
          t.id + n + z,
        );
    return s("div", {
      class: P("stage", t.status, k && "held", !t.table && "open"),
      ref: a,
      "aria-hidden": "true",
      children: [
        s("div", {
          class: "space",
          children: s("div", {
            class: "top",
            ref: d,
            children: [
              s("i", { class: "shade" }),
              S(o, "far"),
              S(n, "near"),
              s("i", { class: "edge" }),
              s("i", { class: "leg l" }),
              s("i", { class: "leg r" }),
              s("i", {
                class: "net3",
                style: t.timeout ? { "--left": t.timeout.secondsLeft / 60 } : void 0,
                children: s("i", {}),
              }),
              p && s("i", { class: `ball ${p === n ? "near" : "far"}`, ref: y, children: s("i", {}) }),
            ],
          }),
        }),
        i &&
          s("span", {
            class: "sets",
            children: [s("small", { children: m.sets }), s("b", { children: h[f(o)] }), s("b", { children: h[f(n)] })],
          }),
        t.status === "finished" && s("span", { class: "sets word", children: s("small", { children: m.sets }) }),
        e.lost && !c && s("span", { class: "old", children: m.lostFrom(e.lost) }),
        t.table &&
          !l &&
          s("span", { ref: g.aside, class: "plate", children: [s("small", { children: m.table }), t.table] }, t.id),
      ],
    });
  }
  function dn({ v: e, m: t }) {
    let n = [
      ...(t.cards ?? []).map((a) =>
        s(j, { children: [s("i", { class: `card ${a.colour}` }), " ", m[a.colour], ": ", E(e, t[a.player])] }),
      ),
      ...[...new Set([...(t.timeoutUsed ?? []), ...(t.timeout ? [t.timeout.by] : [])])].map((a) =>
        s(j, {
          children: [
            s("span", { class: P("tcard", t.timeout?.by === a && "yet"), children: s("i", { children: "T" }) }),
            " ",
            m.timeoutUsed.toLowerCase(),
            ": ",
            E(e, t[a]),
          ],
        }),
      ),
    ];
    return s(j, { children: n.map((a) => s("p", { children: a })) });
  }
  function fn({ v: e, m: t, near: n, notes: a = !0 }) {
    let o = [...t.sets, ...(t.now ? [t.now] : [])].map((l) => (n === "a" ? l : [l[1], l[0]]).join(":")),
      i = n === "a" ? 0 : 1;
    return s("div", {
      class: "facts",
      children: [
        t.now &&
          s("p", {
            class: "sr",
            children: [
              m.playing,
              ": ",
              E(e, t[n]),
              " ",
              t.now[i],
              ", ",
              E(e, t[W(n)]),
              " ",
              t.now[1 - i],
              ". ",
              m.sets,
              " ",
              D(t)[i],
              ":",
              D(t)[1 - i],
              ". ",
              ae(t) && `${E(e, t[ae(t)])} ${m.serve}.`,
              " ",
              t.timeout && `${m.timeout}: ${E(e, t[t.timeout.by])}, ${t.timeout.secondsLeft} s.`,
              " ",
              t.table && `${ce(m.table)} ${t.table}.`,
            ],
          }),
        t.status === "playing" &&
          (t.timeout
            ? s("p", {
                class: "pause",
                children: s("b", {
                  children: [ce(m.timeout), ": ", E(e, t[t.timeout.by]), ", ", t.timeout.secondsLeft, " s"],
                }),
              })
            : st(t.now)
              ? s("p", { class: "srv", children: ce(m.setOver) })
              : ae(t) &&
                s("p", { class: "srv", children: [s("i", { class: "ball" }), " ", ce(m.serve), " ", E(e, t[ae(t)])] })),
        t.status === "finished" && s("p", { class: "srv", children: ce(m.matchOver) }),
        o.length > 0 &&
          s("p", { children: o.map((l, c) => s("span", { children: [c + 1, ". set ", s("b", { children: l })] })) }),
        a && s(dn, { v: e, m: t }),
      ],
    });
  }
  function hn({ said: e, call: t, who: n, tag: a = "h1", may: o = [] }) {
    let i = a,
      l = (u) => {
        let d = n?.(u),
          r = d && d.length < 18 && u.h.startsWith(d) ? d.length + (u.h[d.length] === ":" ? 1 : 0) : 0;
        return s(j, {
          children: [
            s(i, {
              class: u.h.length - r > 22 ? "much" : void 0,
              children: [
                r > 0 && s("span", { class: "whole", children: u.h.slice(0, r) }),
                r > 0 ? ` ${dt(u.h.slice(r).trim())}` : dt(u.h),
              ],
            }),
            s("p", { children: O(u.p) }),
          ],
        });
      },
      c = T({ all: [] });
    return (
      c.current.of !== e.match?.id && (c.current = { of: e.match?.id, all: [] }),
      e.match && !c.current.all.some((u) => u.h === e.h && u.p === e.p) && c.current.all.push(e),
      (o = [...o, ...(c.current.all.length > 1 ? c.current.all : [])]),
      s("div", {
        class: P("say", t && "call"),
        role: t ? "alert" : void 0,
        children: [
          s("div", { children: l(e) }),
          o.map((u) => s("div", { class: "may", "aria-hidden": "true", children: l(u) })),
        ],
      })
    );
  }
  function os({ v: e, id: t }) {
    let n = ie(e.d, t).sort((a, o) => +!C(a) - +!C(o));
    return s("ol", {
      class: "day",
      children: n.map((a) => {
        let o = Z(a, t),
          [i, l] = o === "a" ? D(a) : [...D(a)].reverse(),
          c = a.winner === t,
          u = a[W(o)];
        return s("li", {
          class: P(a.status, C(a) && (c ? "won" : "beaten"), q(e, t) && "mine"),
          children: s("a", {
            href: `#zapas/${a.id}/${o}`,
            children: [
              s("span", {
                class: "stand",
                children: [
                  s("i", { class: "far", children: a.status === "finished" || a.status === "playing" ? l : "" }),
                  s("i", {
                    class: "near",
                    children:
                      a.status === "finished" || a.status === "playing"
                        ? i
                        : a.status === "called"
                          ? s("em", { class: "plate", children: a.table })
                          : "",
                  }),
                ],
              }),
              s("b", {
                children: C(a)
                  ? c
                    ? m.win
                    : m.loss
                  : a.status === "playing"
                    ? m.playing
                    : a.status === "called"
                      ? m.called.toLowerCase()
                      : m.waiting,
              }),
              s("span", { children: u ? E(e, u) : qe(e.d, a, W(o)) }),
              s("small", { children: a.status === "walkover" ? m.walkover : O(_e(e.d, a)) }),
            ],
          }),
        });
      }),
    });
  }
  function is({ v: e, id: t }) {
    let n = It(e.d, t, t === e.me);
    return n
      ? s("a", {
          class: "spot",
          href: `#skupiny/${n.g.id}`,
          children: [
            s("i", {
              class: "bars",
              children: n.g.standings.map((a) => s("i", { class: a.player === t ? P("on", q(e, t) && "you") : "" })),
            }),
            s("span", { children: O(n.text) }),
          ],
        })
      : null;
  }
  var mn = ({ v: e, id: t }) =>
    s("section", { class: "days", children: [s("h2", { children: m.day }), s(os, { v: e, id: t })] });
  function gn({ v: e, id: t, tag: n = "h1", keep: a, days: o }) {
    let i = t === e.me,
      l = K(e.d, t, i),
      c = e.d.divisions.find((d) => d.places?.includes(t)),
      u = l.match?.status === "called";
    return s(j, {
      children: [
        s(hn, {
          said: l,
          call: u && i,
          who: () => E(e, t),
          tag: n,
          may: l.match ? it(e.d, l.match, [l.side], e.me) : [],
        }),
        a,
        l.match &&
          s(j, {
            children: [s(un, { v: e, m: l.match, near: l.side }, "stage"), s(fn, { v: e, m: l.match, near: l.side })],
          }),
        !l.match && c && s(mt, { v: e, id: c.id }),
        s(is, { v: e, id: t }),
        o && s(mn, { v: e, id: t }),
      ],
    });
  }
  function ht({ v: e, value: t, set: n, auto: a }) {
    let o = T(null);
    return s("form", {
      class: "find",
      role: "search",
      onSubmit: (i) => {
        (i.preventDefault(), o.current?.blur());
      },
      children: [
        s("label", { for: "hladaj", children: m.find }),
        s("div", {
          children: [
            s("input", {
              ref: o,
              id: "hladaj",
              placeholder: m.find,
              type: "search",
              autocomplete: "off",
              autocorrect: "off",
              spellcheck: !1,
              value: t,
              onInput: (i) => n(i.currentTarget.value),
              enterkeyhint: "search",
            }),
            t &&
              s("button", {
                type: "button",
                onClick: () => {
                  (n(""), o.current?.focus());
                },
                children: m.clear,
              }),
          ],
        }),
      ],
    });
  }
  function _n({ v: e, q: t }) {
    let n = Object.keys(e.d.players)
      .filter((a) => Pe(E(e, a), t))
      .sort((a, o) => E(e, a).localeCompare(E(e, o), "sk"));
    return n.length
      ? s("ul", {
          class: "people",
          children: n.map((a) =>
            s("li", {
              children: s("a", {
                href: `#hraci/${a}`,
                class: P(q(e, a) && "you"),
                children: [s("b", { children: E(e, a) }), s("span", { children: O(Gt(e.d, a)) })],
              }),
            }),
          ),
        })
      : s("p", { class: "nothing", role: "status", children: m.none(t) });
  }
  var oe = (e, t, n) => {
    let a = new URLSearchParams(e.query);
    n ? a.set(t, n) : a.delete(t);
    let o = a.toString();
    (history.replaceState(
      history.state,
      "",
      `${location.pathname}${location.search}#${e.path.join("/") || "teraz"}${o ? "?" + o : ""}`,
    ),
      dispatchEvent(new Event("hashchange")));
  };
  function nn({ v: e }) {
    let t = e.d.progress,
      n = e.d.matches.filter((a) => a.status === "playing").length;
    return s("section", {
      class: "progress",
      children: [
        s("p", {
          class: "balls",
          "aria-hidden": "true",
          children: Array.from({ length: t.total }, (a, o) =>
            s("i", { class: o < t.played ? "past" : o < t.played + n ? "now" : "" }),
          ),
        }),
        s("p", {
          children: [
            s("b", { children: [O(m.progress(t.played, t.total)), "."] }),
            t.playoffStillToCome && ` ${O(m.toCome)}`,
          ],
        }),
        t.played < t.total && s("p", { children: O(m.present(t.present, t.playing)) }),
      ],
    });
  }
  function mt({ v: e, id: t, title: n }) {
    let a = e.d.divisions.find((o) => o.id === t);
    return a.places
      ? s("section", {
          class: "podium",
          children: [
            s("h2", { children: n ?? `${m.winners}: ${a.name}` }),
            s("ol", {
              children: a.places.map((o, i) =>
                s("li", {
                  class: P(`p${i + 1}`, q(e, o) && "you"),
                  children: [s("a", { href: `#hraci/${o}`, children: E(e, o) }), s("i", { children: i + 1 })],
                }),
              ),
            }),
          ],
        })
      : null;
  }
  var Ve = ({ v: e }) => {
      let t = e.d.players[e.me ?? e.follow[0]]?.division,
        n = e.d.divisions.filter((a) => a.places).sort((a, o) => +(o.id === t) - +(a.id === t));
      return n.length ? s("div", { class: "winners", children: n.map((a) => s(mt, { v: e, id: a.id })) }) : null;
    },
    sn = ({ v: e }) =>
      e.me
        ? null
        : s("section", { class: "how", children: [s("h2", { children: m.myTitle }), s("p", { children: m.myHow })] });
  function an({ v: e, match: t, near: n }) {
    let a = e.d,
      o = e.query.get("meno") ?? "",
      i = (p) => oe(e, "meno", p),
      l = a.divisions.every((p) => p.places),
      c = [...(e.me ? [e.me] : []), ...e.follow.filter((p) => p !== e.me && a.players[p])],
      u = e.me ?? [...c].sort((p, _) => K(a, _).urgent - K(a, p).urgent)[0],
      d = c.filter((p) => p !== u),
      r = o.trim().length > 0,
      f =
        d.length > 0 &&
        s("section", {
          class: "also",
          children: [
            s("h2", { children: m.followed }),
            s("ul", {
              children: d.map((p) => {
                let _ = K(a, p);
                return s("li", {
                  children: s("a", {
                    class: "you",
                    href: `#hraci/${p}`,
                    children: [s("b", { children: O(_.h) }), s("span", { children: O(_.p) })],
                  }),
                });
              }),
            }),
          ],
        });
    if (t) {
      let p = n ?? ((q(e, t.b) && t.a !== e.me) || (t.winner && t.winner === t.b) ? "b" : "a");
      return s("div", {
        class: "now split match",
        children: [
          s("div", {
            class: "front",
            children: [
              s(hn, {
                said: ge(a, t, p, t[p] === e.me),
                call: t.status === "called" && t[p] === e.me,
                who: (_) => E(e, t[_.side]),
                may: it(a, t, ["a", "b"], e.me),
              }),
              s(un, { v: e, m: t, near: p }),
              s(fn, { v: e, m: t, near: p, notes: !1 }),
              s("p", {
                class: "acts",
                children: [
                  t.a &&
                    t.b &&
                    s("a", {
                      class: "btn",
                      href: `#zapas/${t.id}/${W(p)}`,
                      onClick: (_) => {
                        (_.preventDefault(), location.replace(`#zapas/${t.id}/${W(p)}`));
                      },
                      children: m.turn,
                    }),
                  s("a", { class: "btn", href: "#teraz", onClick: () => Yt(t.id, p), children: m.close }),
                ],
              }),
              s("p", {
                class: "both",
                children: [
                  s("span", { children: [m.card, ":"] }),
                  [p, W(p)].map(
                    (_) =>
                      t[_] && s("a", { class: P(q(e, t[_]) && "you"), href: `#hraci/${t[_]}`, children: E(e, t[_]) }),
                  ),
                ],
              }),
              s("div", { class: "facts notes", children: s(dn, { v: e, m: t }) }),
            ],
          }),
          s(ut, {
            v: e,
            title: t.status === "playing" || t.status === "called" ? m.otherTables : m.tables,
            without: t.status === "playing" || t.status === "called" ? t.table : null,
            last: t.fresh ? t.table : null,
          }),
        ],
      });
    }
    if (u) {
      let p = K(a, u, u === e.me),
        _ = p.match && (p.match.status === "playing" || p.match.status === "called") ? p.match.table : null;
      return s("div", {
        class: "now split",
        children: [
          s("div", { class: "front", children: s(gn, { v: e, id: u }) }),
          s("div", {
            class: "rest",
            children: [
              f,
              l && s(Ve, { v: e }),
              !l &&
                s(ut, {
                  v: e,
                  title: _ ? m.otherTables : m.tables,
                  without: _,
                  last: p.match?.fresh ? p.match.table : null,
                }),
              s(mn, { v: e, id: u }),
              !l && s(Ve, { v: e }),
              s(nn, { v: e }),
              s(sn, { v: e }),
            ],
          }),
        ],
      });
    }
    let h = a.tables.filter((p) => p.match).length;
    return s("div", {
      class: "now wide",
      children: [
        s("div", {
          class: "lead",
          children: [
            s("h1", { children: l ? m.finished : e.kind === "before" ? m.notYet : m.play(h) }),
            s(ht, { v: e, value: o, set: i }),
          ],
        }),
        r
          ? s(_n, { v: e, q: o })
          : s(j, { children: [l && s(Ve, { v: e }), !l && s(ut, { v: e, title: m.tables }), !l && s(Ve, { v: e })] }),
        s("div", { class: "base", children: [s(nn, { v: e }), s(sn, { v: e })] }),
      ],
    });
  }
  function on({ items: e, on: t, label: n }) {
    return s("div", {
      class: "chips",
      role: "group",
      "aria-label": n,
      children: e.map(([a, o, i]) => s("button", { type: "button", "aria-pressed": a === t, onClick: i, children: o })),
    });
  }
  function rs({ v: e }) {
    let t = e.query.get("meno") ?? "",
      n = (r, f) => (f.includes(e.query.get(r) ?? "") ? e.query.get(r) : ""),
      a = n("stav", ["now", "soon", "past"]),
      o = n(
        "div",
        e.d.divisions.map((r) => r.id),
      ),
      i = (r) => (!o || r.division === o) && (!t || [r.a, r.b].some((f) => f && Pe(E(e, f), t))),
      l = e.d.tables.flatMap((r) => r.next),
      c = (r) => (r.status === "called" ? -1 : l.includes(r.id) ? l.indexOf(r.id) : 999),
      u = {
        now: e.d.matches.filter((r) => r.status === "playing"),
        soon: e.d.matches.filter((r) => r.status === "called" || r.status === "waiting").sort((r, f) => c(r) - c(f)),
        past: e.d.matches.filter(C).reverse(),
      },
      d = !t || Object.keys(e.d.players).some((r) => Pe(E(e, r), t));
    return s("div", {
      class: "list",
      children: [
        s("h1", { children: m.nav.zapasy }),
        s("div", {
          class: "tools",
          children: [
            s(ht, { v: e, value: t, set: (r) => oe(e, "meno", r) }),
            s(on, {
              label: "Stav",
              on: a,
              items: [
                ["", m.filters.all, () => oe(e, "stav", "")],
                ...["now", "soon", "past"].map((r) => [r, m.filters[r], () => oe(e, "stav", r)]),
              ],
            }),
            s(on, {
              label: "Divízia",
              on: o,
              items: [
                ["", m.allDivs, () => oe(e, "div", "")],
                ...e.d.divisions.map((r) => [r.id, r.name, () => oe(e, "div", r.id)]),
              ],
            }),
          ],
        }),
        d
          ? ["now", "soon", "past"]
              .filter((r) => !a || a === r)
              .map((r) => {
                let f = u[r].filter(i);
                return s("section", {
                  children: [
                    s("h2", { children: [m.sections[r], " ", s("span", { class: "n", children: f.length })] }),
                    f.length
                      ? s(j, {
                          children: [
                            s("div", { class: "minis", children: f.map((h) => s(be, { v: e, m: h }, h.id)) }),
                            r === "now" && s(ft, {}),
                          ],
                        })
                      : s("p", { class: "nothing", children: m.noneHere[r] }),
                  ],
                });
              })
          : s("p", { class: "nothing", role: "status", children: m.none(t) }),
      ],
    });
  }
  var yn = (e) =>
      s(j, {
        children: [
          s("td", { children: e.played }),
          s("td", { children: e.won }),
          s("td", { children: e.lost }),
          s("td", { children: e.sets.join(":") }),
          s("td", { children: e.points.join(":") }),
        ],
      }),
    bn = s("tr", {
      children: [
        s("th", { scope: "col", class: "who", children: s("span", { class: "sr", children: "hráč" }) }),
        m.cols.map((e, t) =>
          s("th", {
            scope: "col",
            children:
              t < 3
                ? s(j, {
                    children: [
                      s("span", { class: "wide", children: e }),
                      s("abbr", { title: e, "aria-hidden": "true", children: e[0].toUpperCase() }),
                    ],
                  })
                : e,
          }),
        ),
      ],
    });
  function ls({ v: e, g: t }) {
    let n = t.standings.reduce((o, i, l) => (i.goesThrough ? l : o), -1),
      a = t.standings.some((o) => o.played);
    return s(j, {
      children: [
        s("table", {
          class: "group",
          children: [
            s("thead", { children: bn }),
            s("tbody", {
              children: t.standings.map((o, i) => {
                let l = e.d.players[o.player],
                  c = a && o.goesThrough;
                return s(j, {
                  children: [
                    s(
                      "tr",
                      {
                        class: P(c ? "in" : "off", q(e, o.player) && "you", l.outside && "outside"),
                        children: [
                          s("th", {
                            scope: "row",
                            class: "who",
                            children: [
                              s("i", { children: a ? o.place : "" }),
                              s("a", { href: `#hraci/${o.player}`, children: l.name }),
                              l.outside
                                ? s("small", { children: m.outside })
                                : l.withdrawn
                                  ? s("small", { children: m.withdrawn })
                                  : null,
                            ],
                          }),
                          yn(o),
                        ],
                      },
                      o.player,
                    ),
                    a &&
                      i === n &&
                      s("tr", {
                        class: "netrow",
                        children: s("td", {
                          colSpan: 6,
                          children: s("span", { children: t.final ? m.over : m.overSoFar }),
                        }),
                      }),
                  ],
                });
              }),
            }),
          ],
        }),
        !t.through && s("p", { class: "note", children: m.noLimit }),
      ],
    });
  }
  function cs({ v: e, g: t }) {
    return s("div", {
      class: "level",
      children: t.smallTables.map((n) =>
        s("section", {
          class: "small",
          children: [
            s("h2", { children: t.final ? m.level : m.levelSoFar }),
            s("table", {
              children: [
                s("thead", { children: bn }),
                s("tbody", {
                  children: n.rows.map((a) =>
                    s("tr", {
                      class: P(q(e, a.player) && "you"),
                      children: [
                        s("th", {
                          scope: "row",
                          class: "who",
                          children: s("a", { href: `#hraci/${a.player}`, children: E(e, a.player) }),
                        }),
                        yn(a),
                      ],
                    }),
                  ),
                }),
              ],
            }),
            n.decided && s("p", { children: (t.final ? m.decided : m.decidedSoFar)[n.decided] }),
          ],
        }),
      ),
    });
  }
  function ps({ v: e }) {
    let t = [e.me, ...e.follow].map((c) => c && re(e.d, c)?.g.id).find(Boolean),
      n = e.path[1] ?? t ?? (e.d.groups.find((c) => !c.final) ?? e.d.groups[0]).id,
      a = e.d.groups.find((c) => c.id === n);
    if (!a) return s(ve, {});
    let o = e.d.divisions.find((c) => c.id === a.division),
      i = T({ id: "", on: !1 });
    i.current.id !== n && (i.current = { id: n, on: !a.final });
    let l = (c) => e.d.groups.find((u) => u.division === c).id;
    return s("div", {
      class: "groups split",
      children: [
        s("div", {
          class: "front",
          children: [
            s("h1", { children: [m.group, " ", a.name, s("small", { children: o.name })] }),
            s("nav", {
              class: "pick",
              "aria-label": m.nav.skupiny,
              children: [
                s("p", {
                  class: "chips",
                  children: e.d.divisions.map((c) =>
                    s("a", {
                      href: `#skupiny/${c.id === o.id ? n : t && e.d.groups.find((u) => u.id === t).division === c.id ? t : l(c.id)}`,
                      "aria-current": c.id === o.id ? "true" : void 0,
                      children: c.name,
                    }),
                  ),
                }),
                s("p", {
                  children: e.d.groups
                    .filter((c) => c.division === o.id)
                    .map((c) =>
                      s("a", {
                        href: `#skupiny/${c.id}`,
                        "aria-current": c.id === n ? "true" : void 0,
                        class: P(c.id === t && "you"),
                        children: [s("span", { class: "sr", children: [m.group, " "] }), c.name],
                      }),
                    ),
                }),
              ],
            }),
            s(ls, { v: e, g: a }),
          ],
        }),
        s("div", {
          class: "rest",
          children: s("section", {
            children: [
              s("h2", { children: m.groupMatches }),
              s("div", {
                class: "minis one",
                children: e.d.matches
                  .filter((c) => c.group === a.id)
                  .map((c) => s(be, { v: e, m: c, meta: !1, tag: C(c) ? void 0 : `${m.table} ${c.table}` }, c.id)),
              }),
              i.current.on && s(ft, {}),
            ],
          }),
        }),
        s(cs, { v: e, g: a }),
      ],
    });
  }
  function rn({ v: e, edges: t }) {
    let n = T(null),
      [a, o] = I([]),
      i = T(null),
      l = (u) => e.d.matches.find((d) => d.id === u),
      c = t.map((u) => `${u.from}${l(u.from).winner ?? ""}`).join();
    return (
      B(() => {
        let u = n.current,
          d = u.parentElement,
          r = () => {
            let h = d.getBoundingClientRect(),
              p = matchMedia("(min-width:900px)").matches || !d.classList.contains("tree"),
              _ = (v, y) => {
                let g = d.querySelector(`[data-m="${v}"] .surf`),
                  b = (y ? g.querySelector(`.half.${y}`) : g).getBoundingClientRect(),
                  k = g.getBoundingClientRect();
                return {
                  l: k.left - h.left + d.scrollLeft,
                  r: k.right - h.left + d.scrollLeft,
                  t: k.top - h.top,
                  b: k.bottom - h.top,
                  y: (b.top + b.bottom) / 2 - h.top,
                };
              };
            o(
              t.map((v) => {
                let y = l(v.from),
                  g = y.winner ? (y.winner === y.a ? "a" : "b") : null,
                  b = _(v.from, g && (v.lose ? W(g) : g)),
                  k = _(v.to, v.slot),
                  $ = g ? b.y : b.y + (p && !v.route.startsWith("q") ? (v.lose ? 6 : -6) : 0);
                if (p) {
                  let A = k.l > b.l,
                    V = A ? b.r : b.l,
                    F = A ? k.l : k.r,
                    N = V + (F - V) * (v.lose ? 0.32 : 0.64);
                  return `M${V} ${$}H${N}V${k.y}H${F}`;
                }
                if (v.route === "down" || v.route === "up") {
                  let A = b.l < 60 ? b.l + (b.r - b.l) * 0.84 : b.l + (b.r - b.l) * 0.16;
                  return v.route === "down" ? `M${A} ${b.b}V${k.t}` : `M${A} ${b.t}V${k.b}`;
                }
                let w = v.route === "left",
                  S = w ? b.l : b.r,
                  x = w ? k.l : k.r,
                  z = w ? Math.min(S, x) - (v.lose ? 20 : 10) : Math.max(S, x) + (v.lose ? 20 : 10);
                return `M${S} ${$}H${z}V${k.y}H${x}`;
              }),
            );
          };
        r();
        let f = new ResizeObserver(r);
        return (f.observe(d), document.fonts?.ready.then(r), () => f.disconnect());
      }, [c]),
      B(() => {
        let u = new Set(t.filter((r) => l(r.from).winner).map((r) => r.from + r.to)),
          d = i.current;
        a.length &&
          ((i.current = u),
          !(!d || R()) &&
            t.forEach((r, f) => {
              let h = r.from + r.to;
              u.has(h) &&
                !d.has(h) &&
                n.current.querySelectorAll(`[data-i="${f}"]`).forEach((p) =>
                  p.animate(
                    [
                      { strokeDasharray: "1 1", strokeDashoffset: "1" },
                      { strokeDasharray: "1 1", strokeDashoffset: "0" },
                    ],
                    { duration: 1e3, delay: 600, easing: "cubic-bezier(.4,0,.3,1)", fill: "backwards" },
                  ),
                );
            }));
      }, [a]),
      s("svg", {
        class: "lines",
        ref: n,
        "aria-hidden": "true",
        children: t.map((u, d) => {
          let r = l(u.from),
            f = !!r.winner;
          return (
            a[d] &&
            s(j, {
              children: [
                s("path", { d: a[d], class: P(u.lose && "lose") }),
                f &&
                  !u.lose &&
                  s("path", { d: a[d], pathLength: 1, "data-i": d, class: P("sure", q(e, r.winner) && "you") }),
              ],
            })
          );
        }),
      })
    );
  }
  function us({ v: e, id: t }) {
    let n = e.d.matches.filter((g) => g.division === t && g.stage !== "group"),
      a = n.find((g) => g.stage === "final"),
      o = n.find((g) => g.stage === "third"),
      i = (g) => (g.from ?? []).map((b) => n.find((k) => b.endsWith(` ${k.id}`))),
      l = i(a),
      c = l.map(i),
      u = (g) => (g.table && !C(g) ? `${m.table} ${g.table}` : void 0),
      d = (g, b, k, $, w = !1) => ({ from: g.id, to: b.id, slot: k, route: $, lose: w }),
      r = (g, b) =>
        s("div", {
          class: `box ${b}`,
          "data-m": g.id,
          children: [
            s("h2", { children: [ee[g.stage], g.stage === "third" && s("small", { children: m.thirdWho })] }),
            s(be, { v: e, m: g, meta: !1, tag: u(g) }),
          ],
        }),
      f = ["a", "b"],
      [h, p] = I(0),
      _ = T(0);
    if (
      (Q(() => {
        let g = document.querySelector(".jump [aria-current]"),
          b = g?.parentElement;
        g &&
          b &&
          b.scrollWidth > b.clientWidth &&
          b.scrollTo({ left: g.offsetLeft - (b.clientWidth - g.offsetWidth) / 2 });
      }, [h]),
      c.flat().some((g) => i(g).length))
    ) {
      let g = [[a]];
      for (; g[0].some(($) => i($).length);) g.unshift(g[0].flatMap(i));
      let b = g
          .slice(1)
          .flat()
          .flatMap(($) => i($).map((w, S) => d(w, $, f[S], "q"))),
        k = ($) => {
          (p($), (_.current = Date.now() + 900));
          let w = document.querySelector(".rounds"),
            S = w.querySelectorAll(":scope > section")[$];
          w.scrollTo({ left: S.offsetLeft - 16, behavior: R() ? "auto" : "smooth" });
          let x = S.querySelector(".mine") ?? S.querySelector(".slot");
          scrollTo({
            top: x.getBoundingClientRect().top + scrollY - innerHeight / 3,
            behavior: R() ? "auto" : "smooth",
          });
        };
      return s(j, {
        children: [
          s("p", {
            class: "chips jump",
            "data-craft": "ok",
            children: g.map(($, w) =>
              s("button", {
                type: "button",
                "aria-current": w === h ? "true" : void 0,
                onClick: () => k(w),
                children: ee[$[0].stage],
              }),
            ),
          }),
          s("div", {
            class: "rounds",
            onScroll: ($) => {
              let w = $.currentTarget,
                S = w.scrollLeft;
              Date.now() < _.current ||
                p(
                  w.scrollWidth - w.clientWidth - S < 8
                    ? g.length - 1
                    : [...w.querySelectorAll(":scope > section")].filter((x) => x.offsetLeft - 80 <= S).length - 1,
                );
            },
            tabIndex: 0,
            role: "group",
            "aria-label": m.nav.playoff,
            children: [
              g.map(($, w) =>
                s("section", {
                  children: [
                    s("h2", { children: ee[$[0].stage] }),
                    s("div", {
                      children: $.map((S) =>
                        s("div", {
                          class: "slot",
                          "data-m": S.id,
                          children: s(be, { v: e, m: S, meta: !1, tag: u(S) }),
                        }),
                      ),
                    }),
                    w === g.length - 1 &&
                      o &&
                      s("div", {
                        class: "alone",
                        children: [
                          s("h2", { children: [ee.third, s("small", { children: m.thirdWho })] }),
                          s(be, { v: e, m: o, meta: !1 }),
                        ],
                      }),
                  ],
                }),
              ),
              s(rn, { v: e, edges: b }),
            ],
          }),
        ],
      });
    }
    let v = c.flat().length > 0,
      y = [
        d(l[0], a, "a", "right"),
        d(l[1], a, "b", "left"),
        ...(o ? [d(l[0], o, "a", "left", !0), d(l[1], o, "b", "right", !0)] : []),
        ...c.flatMap((g, b) => g.map((k, $) => d(k, l[b], f[$], b ? "up" : "down"))),
      ];
    return s("div", {
      class: P("tree", v && "deep"),
      children: [
        v && c[0].map((g, b) => r(g, `q${b + 1}`)),
        r(l[0], "s1"),
        r(a, "f"),
        r(l[1], "s2"),
        v && c[1].map((g, b) => r(g, `q${b + 3}`)),
        o && r(o, "t"),
        s(rn, { v: e, edges: y }),
        s("p", {
          class: "key",
          children: [
            s("span", { children: [s("i", {}), m.winnerGoes] }),
            s("span", { children: [s("i", { class: "lose" }), m.loserGoes] }),
            n.some((g) => g.timeoutUsed?.length && !C(g)) &&
              s("span", { children: [s("span", { class: "tcard", children: s("i", { children: "T" }) }), m.legendT] }),
          ],
        }),
      ],
    });
  }
  function ds({ v: e }) {
    let t = e.me ?? e.follow[0],
      n =
        e.path[1] ??
        e.d.divisions.find((i) => i.stage === "playoff")?.id ??
        (t && e.d.players[t]?.division) ??
        e.d.divisions[0].id,
      a = e.d.divisions.find((i) => i.id === n);
    if (!a) return s(ve, {});
    let o = e.d.matches.some((i) => i.division === n && i.stage !== "group");
    return s("div", {
      class: "playoff",
      children: [
        s("h1", { children: [m.nav.playoff, s("small", { children: a.name })] }),
        s("nav", {
          class: "chips",
          "aria-label": "Divízia",
          children: e.d.divisions.map((i) =>
            s("a", { href: `#playoff/${i.id}`, "aria-current": i.id === n ? "true" : void 0, children: i.name }),
          ),
        }),
        a.places && s(mt, { v: e, id: n, title: m.winners }),
        o
          ? s(us, { v: e, id: n })
          : a.places
            ? s("p", { class: "note", children: m.onlyGroup })
            : s("section", {
                class: "tocome",
                children: [
                  s("div", {
                    children: [
                      s("svg", {
                        class: "ghost",
                        viewBox: "0 0 220 130",
                        "aria-hidden": "true",
                        children: [
                          s("path", { d: "M2 2h74v34H2zM2 94h74v34H2zM144 46h74v38h-74z", class: "t" }),
                          s("path", { d: "M76 19h34v37h34M76 111h34V74h34" }),
                        ],
                      }),
                      s("h2", { children: O(m.noBracket) }),
                      s("p", { children: m.noBracketWhy }),
                    ],
                  }),
                  e.d.groups.some((i) => i.division === n && i.standings.some((l) => l.played)) &&
                    s("div", {
                      children: [
                        s("h3", { children: m.noBracketGroups }),
                        s("ul", {
                          class: "going",
                          children: e.d.groups
                            .filter((i) => i.division === n)
                            .map((i) =>
                              s("li", {
                                children: [
                                  s("a", {
                                    href: `#skupiny/${i.id}`,
                                    children: [
                                      s("b", { children: [m.group, " ", i.name] }),
                                      !i.final && s("small", { children: m.soFar }),
                                    ],
                                  }),
                                  i.standings
                                    .filter((l) => l.goesThrough && l.played)
                                    .map((l) =>
                                      s("a", {
                                        class: P("row", q(e, l.player) && "you"),
                                        href: `#hraci/${l.player}`,
                                        children: E(e, l.player),
                                      }),
                                    ),
                                ],
                              }),
                            ),
                        }),
                      ],
                    }),
                ],
              }),
      ],
    });
  }
  function fs({ v: e }) {
    let t = e.path[1];
    if (t && !e.d.players[t]) return s(ve, {});
    if (!t) {
      let a = e.query.get("meno") ?? "";
      return s("div", {
        class: "list",
        children: [
          s("h1", { children: m.nav.hraci }),
          s("div", { class: "tools", children: s(ht, { v: e, value: a, set: (o) => oe(e, "meno", o) }) }),
          s(_n, { v: e, q: a }),
        ],
      });
    }
    let n = e.follow.includes(t);
    return s("div", {
      class: "one",
      children: s("div", {
        class: "split",
        children: s("div", {
          class: "front",
          children: s(gn, {
            v: e,
            id: t,
            days: !0,
            keep:
              t !== e.me &&
              s("div", {
                class: "keep",
                children: [
                  s("button", {
                    type: "button",
                    class: "btn",
                    "aria-pressed": n,
                    onClick: () => e.toggle(t),
                    children: n ? m.unfollow : m.follow,
                  }),
                  s("p", { children: m.followNote }),
                ],
              }),
          }),
        }),
      }),
    });
  }
  var ve = () =>
    s("div", {
      class: "blank",
      children: [
        s("h1", { children: m.missing }),
        s("p", { children: m.missingWhy }),
        s("a", { class: "btn", href: "#teraz", children: m.home }),
      ],
    });
  function vn({ v: e, children: t, call: n, over: a }) {
    let o = e?.path[0] ?? "",
      i = o === "zapas" ? "" : o || "teraz";
    return s(j, {
      children: [
        s("header", {
          "data-craft": "ok",
          class: P("bar", e?.lost && "lost", !!n && "calls", a && "over"),
          children: [
            s("a", { href: "#teraz", children: e?.lost ? m.lost : "Zimný turnaj 2026" }),
            s("p", {
              role: "status",
              children: e
                ? e.lost
                  ? s(j, { children: m.lostFrom(e.lost) })
                  : e.kind === "finished"
                    ? m.ended
                    : e.kind === "before"
                      ? m.soon
                      : s(j, { children: [e.clock, !e.over && `, ${m.live}`] })
                : "",
            }),
            n,
          ],
        }),
        t,
        s("nav", {
          class: "tabs",
          "data-craft": "ok",
          "aria-label": "Časti stránky",
          children: Object.keys(m.nav).map((l) =>
            s("a", {
              href: `#${l}`,
              "aria-current": i === l ? "page" : void 0,
              onClick: () => {
                i === l && scrollTo({ top: 0, behavior: R() ? "auto" : "smooth" });
              },
              children: m.nav[l],
            }),
          ),
        }),
      ],
    });
  }
  var hs = ({ v: e }) =>
    s("details", {
      class: "astext",
      children: [
        s("summary", { children: m.asText }),
        s("p", { "data-plain-summary": !0, children: Zt(e.d) }),
        s("p", { children: e.d.tournament.venue }),
      ],
    });
  function wn({ v: e }) {
    let [t, n, a] = e.path,
      o = e.me ? K(e.d, e.me, !0) : null,
      i = o?.match?.status === "called" ? o.match : null,
      l = !t || t === "teraz" || (t === "zapas" && n === i?.id) || (t === "hraci" && n === e.me),
      c;
    if (!t || t === "teraz") c = s(an, { v: e }, "teraz");
    else if (t === "zapas") {
      let h = e.d.matches.find((p) => p.id === n);
      c = h ? s(an, { v: e, match: h, near: a === "a" || a === "b" ? a : void 0 }, "zapas") : s(ve, {});
    } else
      t === "zapasy"
        ? (c = s(rs, { v: e }))
        : t === "skupiny"
          ? (c = s(ps, { v: e }))
          : t === "playoff"
            ? (c = s(ds, { v: e }))
            : t === "hraci"
              ? (c = s(fs, { v: e }))
              : (c = s(ve, {}));
    let [u, d] = I(!1),
      r = !!i && l;
    Q(() => {
      let h = r && document.querySelector(".stage");
      if (!h) {
        d(!1);
        return;
      }
      let p = new IntersectionObserver(([_]) => d(!_.isIntersecting && _.boundingClientRect.top < 60), {
        rootMargin: "-60px 0px -40% 0px",
      });
      return (p.observe(h), () => p.disconnect());
    }, [r, i?.id, t]);
    let f =
      i &&
      (!l || u) &&
      s("section", {
        "aria-label": m.myTitle,
        class: "callwrap",
        children: s("a", {
          class: "callbar",
          href: "#teraz",
          onClick: () => {
            l && scrollTo({ top: 0, behavior: R() ? "auto" : "smooth" });
          },
          children: [s("b", { children: dt(o.h) }), s("span", { children: m.callBar })],
        }),
      });
    return s(vn, {
      v: e,
      call: f,
      over: l,
      children: s("main", { id: "obsah", class: P(e.lost && "stale"), children: [c, s(hs, { v: e })] }),
    });
  }
  function kn({ busy: e, tries: t, again: n }) {
    return s(vn, {
      v: null,
      children: s("main", {
        id: "obsah",
        children: s("div", {
          class: P("blank fail", e && "busy"),
          children: [
            s("div", {
              class: "cut",
              "aria-hidden": "true",
              children: [s("i", {}), s("i", {}), s("i", { class: "ball" })],
            }),
            s("div", {
              class: "what",
              children: [
                s("h1", { children: e ? m.loading : m.failed }),
                s("p", { children: e ? " " : t > 0 ? m.stillNot : m.failedWhy }),
                s("button", {
                  type: "button",
                  class: "btn",
                  "aria-disabled": e,
                  onClick: () => !e && n(),
                  children: m.again,
                }),
              ],
            }),
          ],
        }),
      }),
    });
  }
  var $n = {
    note: "Sample data. All names are made up.",
    tournament: {
      name: "Zimný turnaj 2026",
      venue: "Mestská športová hala",
      date: "2026-12-29",
      now: "13:42",
      bestOf: 3,
    },
    progress: { present: 28, playing: 28, played: 41, total: 50, playoffStillToCome: !0 },
    divisions: [
      { id: "kids", name: "Deti do 18", stage: "playoff" },
      { id: "men", name: "Muži 18–35", stage: "groups" },
      { id: "women", name: "Ženy", stage: "completed", places: ["p25", "p26", "p27"] },
    ],
    players: {
      p1: { name: "Samuel Malík", division: "kids" },
      p2: { name: "Nina Vlčková", division: "kids" },
      p3: { name: "Tobias Hruška", division: "kids" },
      p4: { name: "Ema Šťastná", division: "kids" },
      p5: { name: "Leo Jesenský", division: "kids" },
      p6: { name: "Sára Poláková", division: "kids" },
      p7: { name: "Alex Sokol", division: "kids" },
      p8: { name: "Viki Bielik", division: "kids" },
      p9: { name: "Adam Kováč", division: "men" },
      p10: { name: "Boris Horváth", division: "men" },
      p11: { name: "Cyril Baláž", division: "men" },
      p12: { name: "Dušan Šimko", division: "men" },
      p13: { name: "Erik Ďurica", division: "men", outside: !0 },
      p14: { name: "Filip Žilka", division: "men" },
      p15: { name: "Gabriel Ťažký", division: "men" },
      p16: { name: "Hugo Čierny", division: "men" },
      p17: { name: "Igor Ľupták", division: "men" },
      p18: { name: "Kubo", division: "men" },
      p19: { name: "Kristián Mráz", division: "men" },
      p20: { name: "Lukáš Hrúz", division: "men" },
      p21: { name: "Matej Slivka", division: "men" },
      p22: { name: "Norbert Dvorský", division: "men" },
      p23: { name: "Oliver Krajčír", division: "men", withdrawn: !0 },
      p24: { name: "Patrik Zelenay-Hronský", division: "men" },
      p25: { name: "Zuzana Kováčová", division: "women" },
      p26: { name: "Katarína Bartošová", division: "women" },
      p27: { name: "Lenka Hlinková", division: "women" },
      p28: { name: "Mária Ondrejková", division: "women" },
      p29: { name: "Ivana Wagnerová", division: "women" },
    },
    me: {
      withLink: "p21",
      note: "The player whose personal link is kept on this phone. Without a link nobody is 'me'.",
    },
    tables: [
      { number: 1, status: "free", match: null, next: ["m34", "m35"] },
      { number: 2, status: "playing", match: "m48", next: [] },
      { number: 3, status: "playing", match: "m17", next: ["m18"] },
      { number: 4, status: "playing", match: "m23", next: ["m24"] },
      { number: 5, status: "free", match: null, next: [] },
      { number: 6, status: "out of service", match: null, next: [] },
    ],
    groups: [
      {
        id: "kids-A",
        division: "kids",
        name: "A",
        table: 1,
        players: ["p1", "p2", "p3", "p4"],
        through: 2,
        standings: [
          { place: 1, player: "p1", played: 3, won: 3, lost: 0, sets: [6, 1], points: [76, 51], goesThrough: !0 },
          { place: 2, player: "p2", played: 3, won: 2, lost: 1, sets: [5, 2], points: [74, 49], goesThrough: !0 },
          { place: 3, player: "p3", played: 3, won: 1, lost: 2, sets: [2, 4], points: [40, 60], goesThrough: !1 },
          { place: 4, player: "p4", played: 3, won: 0, lost: 3, sets: [0, 6], points: [37, 67], goesThrough: !1 },
        ],
        smallTables: [],
        final: !0,
      },
      {
        id: "kids-B",
        division: "kids",
        name: "B",
        table: 2,
        players: ["p5", "p6", "p7", "p8"],
        through: 2,
        standings: [
          { place: 1, player: "p5", played: 3, won: 3, lost: 0, sets: [6, 0], points: [66, 32], goesThrough: !0 },
          { place: 2, player: "p7", played: 3, won: 1, lost: 2, sets: [3, 4], points: [50, 64], goesThrough: !0 },
          { place: 3, player: "p6", played: 3, won: 1, lost: 2, sets: [3, 5], points: [66, 74], goesThrough: !1 },
          { place: 4, player: "p8", played: 3, won: 1, lost: 2, sets: [2, 5], points: [63, 75], goesThrough: !1 },
        ],
        smallTables: [
          {
            rows: [
              { player: "p7", played: 2, won: 1, lost: 1, sets: [3, 2], points: [42, 42] },
              { player: "p6", played: 2, won: 1, lost: 1, sets: [3, 3], points: [60, 52] },
              { player: "p8", played: 2, won: 1, lost: 1, sets: [2, 3], points: [45, 53] },
            ],
            decided: "sets",
          },
        ],
        final: !0,
      },
      {
        id: "men-A",
        division: "men",
        name: "A",
        table: 3,
        players: ["p9", "p10", "p11", "p12"],
        through: 2,
        standings: [
          { place: 1, player: "p9", played: 2, won: 2, lost: 0, sets: [4, 0], points: [44, 28], goesThrough: !0 },
          { place: 2, player: "p10", played: 2, won: 1, lost: 1, sets: [2, 2], points: [34, 30], goesThrough: !0 },
          { place: 3, player: "p11", played: 2, won: 1, lost: 1, sets: [2, 2], points: [30, 34], goesThrough: !1 },
          { place: 4, player: "p12", played: 2, won: 0, lost: 2, sets: [0, 4], points: [28, 44], goesThrough: !1 },
        ],
        smallTables: [],
        final: !1,
      },
      {
        id: "men-B",
        division: "men",
        name: "B",
        table: 4,
        players: ["p13", "p14", "p15", "p16"],
        through: 2,
        standings: [
          { place: 1, player: "p14", played: 2, won: 2, lost: 0, sets: [4, 2], points: [62, 43], goesThrough: !0 },
          { place: 2, player: "p13", played: 2, won: 1, lost: 1, sets: [3, 2], points: [46, 44], goesThrough: !1 },
          { place: 3, player: "p15", played: 2, won: 1, lost: 1, sets: [3, 3], points: [49, 54], goesThrough: !0 },
          { place: 4, player: "p16", played: 2, won: 0, lost: 2, sets: [1, 4], points: [36, 52], goesThrough: !1 },
        ],
        smallTables: [],
        final: !1,
      },
      {
        id: "men-C",
        division: "men",
        name: "C",
        table: 5,
        players: ["p17", "p18", "p19", "p20"],
        through: 2,
        standings: [
          { place: 1, player: "p18", played: 3, won: 2, lost: 1, sets: [5, 3], points: [77, 69], goesThrough: !0 },
          { place: 2, player: "p17", played: 3, won: 2, lost: 1, sets: [5, 3], points: [85, 70], goesThrough: !0 },
          { place: 3, player: "p19", played: 3, won: 2, lost: 1, sets: [4, 3], points: [70, 66], goesThrough: !1 },
          { place: 4, player: "p20", played: 3, won: 0, lost: 3, sets: [1, 6], points: [46, 73], goesThrough: !1 },
        ],
        smallTables: [
          {
            rows: [
              { player: "p18", played: 2, won: 1, lost: 1, sets: [3, 2], points: [48, 45] },
              { player: "p17", played: 2, won: 1, lost: 1, sets: [3, 3], points: [63, 60] },
              { player: "p19", played: 2, won: 1, lost: 1, sets: [2, 3], points: [48, 54] },
            ],
            decided: "sets",
          },
        ],
        final: !0,
      },
      {
        id: "men-D",
        division: "men",
        name: "D",
        table: 1,
        players: ["p21", "p22", "p23", "p24"],
        through: 2,
        standings: [
          { place: 1, player: "p21", played: 2, won: 2, lost: 0, sets: [2, 0], points: [22, 17], goesThrough: !0 },
          { place: 2, player: "p22", played: 1, won: 1, lost: 0, sets: [0, 0], points: [0, 0], goesThrough: !0 },
          { place: 3, player: "p24", played: 2, won: 1, lost: 1, sets: [0, 2], points: [17, 22], goesThrough: !1 },
          { place: 4, player: "p23", played: 3, won: 0, lost: 3, sets: [0, 0], points: [0, 0], goesThrough: !1 },
        ],
        smallTables: [],
        final: !1,
      },
      {
        id: "women-A",
        division: "women",
        name: "A",
        table: 2,
        players: ["p25", "p26", "p27", "p28", "p29"],
        through: 0,
        standings: [
          { place: 1, player: "p25", played: 4, won: 4, lost: 0, sets: [8, 0], points: [90, 51], goesThrough: !1 },
          { place: 2, player: "p26", played: 4, won: 3, lost: 1, sets: [6, 3], points: [91, 67], goesThrough: !1 },
          { place: 3, player: "p27", played: 4, won: 2, lost: 2, sets: [5, 4], points: [77, 71], goesThrough: !1 },
          { place: 4, player: "p28", played: 4, won: 1, lost: 3, sets: [2, 7], points: [60, 87], goesThrough: !1 },
          { place: 5, player: "p29", played: 4, won: 0, lost: 4, sets: [1, 8], points: [53, 95], goesThrough: !1 },
        ],
        smallTables: [],
        final: !0,
      },
    ],
    matches: [
      {
        id: "m1",
        division: "kids",
        stage: "group",
        a: "p1",
        b: "p4",
        table: 1,
        status: "finished",
        sets: [
          [11, 5],
          [11, 7],
        ],
        group: "kids-A",
        winner: "p1",
      },
      {
        id: "m2",
        division: "kids",
        stage: "group",
        a: "p2",
        b: "p3",
        table: 1,
        status: "finished",
        sets: [
          [11, 4],
          [11, 4],
        ],
        group: "kids-A",
        winner: "p2",
      },
      {
        id: "m3",
        division: "kids",
        stage: "group",
        a: "p4",
        b: "p3",
        table: 1,
        status: "finished",
        sets: [
          [10, 12],
          [6, 11],
        ],
        group: "kids-A",
        winner: "p3",
      },
      {
        id: "m4",
        division: "kids",
        stage: "group",
        a: "p1",
        b: "p2",
        table: 1,
        status: "finished",
        sets: [
          [12, 10],
          [9, 11],
          [11, 9],
        ],
        group: "kids-A",
        winner: "p1",
      },
      {
        id: "m5",
        division: "kids",
        stage: "group",
        a: "p2",
        b: "p4",
        table: 1,
        status: "finished",
        sets: [
          [11, 3],
          [11, 6],
        ],
        group: "kids-A",
        winner: "p2",
      },
      {
        id: "m6",
        division: "kids",
        stage: "group",
        a: "p3",
        b: "p1",
        table: 1,
        status: "finished",
        sets: [
          [3, 11],
          [6, 11],
        ],
        group: "kids-A",
        winner: "p1",
      },
      {
        id: "m7",
        division: "kids",
        stage: "group",
        a: "p5",
        b: "p8",
        table: 2,
        status: "finished",
        sets: [
          [11, 9],
          [11, 9],
        ],
        group: "kids-B",
        winner: "p5",
      },
      {
        id: "m8",
        division: "kids",
        stage: "group",
        a: "p6",
        b: "p7",
        table: 2,
        status: "finished",
        sets: [
          [11, 4],
          [7, 11],
          [11, 5],
        ],
        group: "kids-B",
        winner: "p6",
      },
      {
        id: "m9",
        division: "kids",
        stage: "group",
        a: "p8",
        b: "p7",
        table: 2,
        status: "finished",
        sets: [
          [7, 11],
          [6, 11],
        ],
        group: "kids-B",
        winner: "p7",
      },
      {
        id: "m10",
        division: "kids",
        stage: "group",
        a: "p5",
        b: "p6",
        table: 2,
        status: "finished",
        sets: [
          [11, 4],
          [11, 2],
        ],
        group: "kids-B",
        winner: "p5",
      },
      {
        id: "m11",
        division: "kids",
        stage: "group",
        a: "p6",
        b: "p8",
        table: 2,
        status: "finished",
        sets: [
          [11, 7],
          [8, 11],
          [12, 14],
        ],
        group: "kids-B",
        winner: "p8",
      },
      {
        id: "m12",
        division: "kids",
        stage: "group",
        a: "p7",
        b: "p5",
        table: 2,
        status: "finished",
        sets: [
          [6, 11],
          [2, 11],
        ],
        group: "kids-B",
        winner: "p5",
      },
      {
        id: "m13",
        division: "men",
        stage: "group",
        a: "p9",
        b: "p12",
        table: 3,
        status: "finished",
        sets: [
          [11, 8],
          [11, 8],
        ],
        group: "men-A",
        winner: "p9",
      },
      {
        id: "m14",
        division: "men",
        stage: "group",
        a: "p10",
        b: "p11",
        table: 3,
        status: "finished",
        sets: [
          [11, 6],
          [11, 2],
        ],
        group: "men-A",
        winner: "p10",
      },
      {
        id: "m15",
        division: "men",
        stage: "group",
        a: "p12",
        b: "p11",
        table: 3,
        status: "finished",
        sets: [
          [7, 11],
          [5, 11],
        ],
        group: "men-A",
        winner: "p11",
      },
      {
        id: "m16",
        division: "men",
        stage: "group",
        a: "p9",
        b: "p10",
        table: 3,
        status: "finished",
        sets: [
          [11, 6],
          [11, 6],
        ],
        group: "men-A",
        winner: "p9",
      },
      {
        id: "m17",
        division: "men",
        stage: "group",
        a: "p10",
        b: "p12",
        table: 3,
        status: "playing",
        sets: [
          [8, 11],
          [11, 6],
        ],
        group: "men-A",
        now: [9, 10],
        server: "b",
        timeoutUsed: ["a"],
      },
      {
        id: "m18",
        division: "men",
        stage: "group",
        a: "p11",
        b: "p9",
        table: 3,
        status: "waiting",
        sets: [],
        group: "men-A",
      },
      {
        id: "m19",
        division: "men",
        stage: "group",
        a: "p13",
        b: "p16",
        table: 4,
        status: "finished",
        sets: [
          [11, 5],
          [11, 9],
        ],
        group: "men-B",
        winner: "p13",
      },
      {
        id: "m20",
        division: "men",
        stage: "group",
        a: "p14",
        b: "p15",
        table: 4,
        status: "finished",
        sets: [
          [10, 12],
          [11, 6],
          [11, 1],
        ],
        group: "men-B",
        winner: "p14",
      },
      {
        id: "m21",
        division: "men",
        stage: "group",
        a: "p16",
        b: "p15",
        table: 4,
        status: "finished",
        sets: [
          [5, 11],
          [11, 8],
          [6, 11],
        ],
        group: "men-B",
        winner: "p15",
      },
      {
        id: "m22",
        division: "men",
        stage: "group",
        a: "p13",
        b: "p14",
        table: 4,
        status: "finished",
        sets: [
          [11, 8],
          [9, 11],
          [4, 11],
        ],
        group: "men-B",
        winner: "p14",
      },
      {
        id: "m23",
        division: "men",
        stage: "group",
        a: "p14",
        b: "p16",
        table: 4,
        status: "playing",
        sets: [],
        group: "men-B",
        now: [5, 3],
        server: "a",
        timeout: { by: "b", secondsLeft: 41 },
        timeoutUsed: ["b"],
        cards: [{ player: "a", colour: "yellow" }],
      },
      {
        id: "m24",
        division: "men",
        stage: "group",
        a: "p15",
        b: "p13",
        table: 4,
        status: "waiting",
        sets: [],
        group: "men-B",
      },
      {
        id: "m25",
        division: "men",
        stage: "group",
        a: "p17",
        b: "p20",
        table: 5,
        status: "finished",
        sets: [
          [11, 4],
          [11, 6],
        ],
        group: "men-C",
        winner: "p17",
      },
      {
        id: "m26",
        division: "men",
        stage: "group",
        a: "p18",
        b: "p19",
        table: 5,
        status: "finished",
        sets: [
          [11, 5],
          [11, 9],
        ],
        group: "men-C",
        winner: "p18",
      },
      {
        id: "m27",
        division: "men",
        stage: "group",
        a: "p20",
        b: "p19",
        table: 5,
        status: "finished",
        sets: [
          [3, 11],
          [9, 11],
        ],
        group: "men-C",
        winner: "p19",
      },
      {
        id: "m28",
        division: "men",
        stage: "group",
        a: "p17",
        b: "p18",
        table: 5,
        status: "finished",
        sets: [
          [11, 7],
          [9, 11],
          [11, 8],
        ],
        group: "men-C",
        winner: "p17",
      },
      {
        id: "m29",
        division: "men",
        stage: "group",
        a: "p18",
        b: "p20",
        table: 5,
        status: "finished",
        sets: [
          [11, 8],
          [7, 11],
          [11, 5],
        ],
        group: "men-C",
        winner: "p18",
      },
      {
        id: "m30",
        division: "men",
        stage: "group",
        a: "p19",
        b: "p17",
        table: 5,
        status: "finished",
        sets: [
          [11, 9],
          [11, 13],
          [12, 10],
        ],
        group: "men-C",
        winner: "p19",
      },
      {
        id: "m31",
        division: "men",
        stage: "group",
        a: "p21",
        b: "p24",
        table: 1,
        status: "finished",
        sets: [
          [11, 8],
          [11, 9],
        ],
        group: "men-D",
        winner: "p21",
      },
      {
        id: "m32",
        division: "men",
        stage: "group",
        a: "p22",
        b: "p23",
        table: 1,
        status: "walkover",
        sets: [],
        group: "men-D",
        winner: "p22",
      },
      {
        id: "m33",
        division: "men",
        stage: "group",
        a: "p24",
        b: "p23",
        table: 1,
        status: "walkover",
        sets: [],
        group: "men-D",
        winner: "p24",
      },
      {
        id: "m34",
        division: "men",
        stage: "group",
        a: "p21",
        b: "p22",
        table: 1,
        status: "called",
        sets: [],
        group: "men-D",
      },
      {
        id: "m35",
        division: "men",
        stage: "group",
        a: "p22",
        b: "p24",
        table: 1,
        status: "waiting",
        sets: [],
        group: "men-D",
      },
      {
        id: "m36",
        division: "men",
        stage: "group",
        a: "p23",
        b: "p21",
        table: 1,
        status: "walkover",
        sets: [],
        group: "men-D",
        winner: "p21",
      },
      {
        id: "m37",
        division: "women",
        stage: "group",
        a: "p26",
        b: "p29",
        table: 2,
        status: "finished",
        sets: [
          [11, 5],
          [11, 5],
        ],
        group: "women-A",
        winner: "p26",
      },
      {
        id: "m38",
        division: "women",
        stage: "group",
        a: "p27",
        b: "p28",
        table: 2,
        status: "finished",
        sets: [
          [11, 5],
          [11, 8],
        ],
        group: "women-A",
        winner: "p27",
      },
      {
        id: "m39",
        division: "women",
        stage: "group",
        a: "p29",
        b: "p27",
        table: 2,
        status: "finished",
        sets: [
          [1, 11],
          [5, 11],
        ],
        group: "women-A",
        winner: "p27",
      },
      {
        id: "m40",
        division: "women",
        stage: "group",
        a: "p25",
        b: "p26",
        table: 2,
        status: "finished",
        sets: [
          [13, 11],
          [11, 6],
        ],
        group: "women-A",
        winner: "p25",
      },
      {
        id: "m41",
        division: "women",
        stage: "group",
        a: "p25",
        b: "p29",
        table: 2,
        status: "finished",
        sets: [
          [11, 8],
          [11, 8],
        ],
        group: "women-A",
        winner: "p25",
      },
      {
        id: "m42",
        division: "women",
        stage: "group",
        a: "p28",
        b: "p26",
        table: 2,
        status: "finished",
        sets: [
          [6, 11],
          [5, 11],
        ],
        group: "women-A",
        winner: "p26",
      },
      {
        id: "m43",
        division: "women",
        stage: "group",
        a: "p27",
        b: "p25",
        table: 2,
        status: "finished",
        sets: [
          [5, 11],
          [6, 11],
        ],
        group: "women-A",
        winner: "p25",
      },
      {
        id: "m44",
        division: "women",
        stage: "group",
        a: "p28",
        b: "p29",
        table: 2,
        status: "finished",
        sets: [
          [11, 2],
          [7, 11],
          [11, 8],
        ],
        group: "women-A",
        winner: "p28",
      },
      {
        id: "m45",
        division: "women",
        stage: "group",
        a: "p25",
        b: "p28",
        table: 2,
        status: "finished",
        sets: [
          [11, 2],
          [11, 5],
        ],
        group: "women-A",
        winner: "p25",
      },
      {
        id: "m46",
        division: "women",
        stage: "group",
        a: "p26",
        b: "p27",
        table: 2,
        status: "finished",
        sets: [
          [8, 11],
          [11, 5],
          [11, 6],
        ],
        group: "women-A",
        winner: "p26",
      },
      {
        id: "m47",
        division: "kids",
        stage: "semifinal",
        a: "p1",
        b: "p7",
        table: 1,
        status: "finished",
        sets: [
          [11, 8],
          [6, 11],
          [11, 9],
        ],
        winner: "p1",
        order: 1,
      },
      {
        id: "m48",
        division: "kids",
        stage: "semifinal",
        a: "p5",
        b: "p2",
        table: 2,
        status: "playing",
        sets: [[11, 9]],
        now: [7, 8],
        server: "a",
        order: 2,
      },
      {
        id: "m49",
        division: "kids",
        stage: "third",
        a: "p7",
        b: null,
        table: null,
        status: "waiting",
        sets: [],
        from: ["loser of m47", "loser of m48"],
      },
      {
        id: "m50",
        division: "kids",
        stage: "final",
        a: "p1",
        b: null,
        table: null,
        status: "waiting",
        sets: [],
        from: ["winner of m47", "winner of m48"],
      },
    ],
    events: [
      { at: 5, type: "point", match: "m17", now: [9, 11] },
      { at: 6, type: "point", match: "m48", now: [8, 8] },
      {
        at: 6,
        type: "finished",
        match: "m17",
        sets: [
          [8, 11],
          [11, 6],
          [9, 11],
        ],
        winner: "p12",
      },
      { at: 17, type: "point", match: "m48", now: [8, 9] },
      { at: 20, type: "started", match: "m34", table: 1, now: [0, 0] },
      { at: 24, type: "point", match: "m48", now: [8, 10] },
      { at: 33, type: "point", match: "m48", now: [8, 11] },
      {
        at: 34,
        type: "set",
        match: "m48",
        sets: [
          [11, 9],
          [8, 11],
        ],
      },
      { at: 42, type: "timeout over", match: "m23" },
      { at: 43, type: "point", match: "m48", now: [1, 0] },
      { at: 45, type: "point", match: "m23", now: [5, 4] },
      { at: 53, type: "point", match: "m48", now: [1, 1] },
      { at: 58, type: "point", match: "m23", now: [5, 5] },
      { at: 67, type: "point", match: "m48", now: [2, 1] },
      { at: 67, type: "point", match: "m23", now: [5, 6] },
      { at: 70, type: "called", match: "m18", table: 3 },
      { at: 75, type: "point", match: "m23", now: [6, 6] },
      { at: 81, type: "point", match: "m48", now: [3, 1] },
      { at: 88, type: "point", match: "m48", now: [4, 1] },
      { at: 89, type: "point", match: "m23", now: [6, 7] },
      { at: 96, type: "point", match: "m48", now: [5, 1] },
      { at: 100, type: "connection lost" },
      { at: 101, type: "point", match: "m23", now: [7, 7] },
      { at: 108, type: "point", match: "m23", now: [7, 8] },
      { at: 109, type: "point", match: "m48", now: [6, 1] },
      { at: 112, type: "connection back" },
      { at: 115, type: "point", match: "m23", now: [8, 8] },
      { at: 118, type: "point", match: "m48", now: [7, 1] },
      { at: 127, type: "point", match: "m48", now: [8, 1] },
      { at: 128, type: "point", match: "m23", now: [8, 9] },
      { at: 133, type: "point", match: "m48", now: [8, 2] },
      { at: 135, type: "point", match: "m23", now: [8, 10] },
      { at: 139, type: "point", match: "m48", now: [8, 3] },
      { at: 142, type: "point", match: "m23", now: [8, 11] },
      { at: 143, type: "set", match: "m23", sets: [[8, 11]] },
      { at: 146, type: "point", match: "m48", now: [9, 3] },
      { at: 148, type: "point", match: "m23", now: [1, 0] },
      { at: 154, type: "point", match: "m48", now: [10, 3] },
      { at: 156, type: "point", match: "m23", now: [2, 0] },
      { at: 161, type: "point", match: "m48", now: [10, 4] },
      { at: 170, type: "point", match: "m23", now: [2, 1] },
      { at: 173, type: "point", match: "m48", now: [11, 4] },
      {
        at: 174,
        type: "finished",
        match: "m48",
        sets: [
          [11, 9],
          [8, 11],
          [11, 4],
        ],
        winner: "p5",
      },
      { at: 182, type: "point", match: "m23", now: [2, 2] },
      { at: 190, type: "point", match: "m23", now: [3, 2] },
      { at: 198, type: "point", match: "m23", now: [3, 3] },
      { at: 204, type: "point", match: "m23", now: [4, 3] },
      { at: 213, type: "point", match: "m23", now: [4, 4] },
      { at: 219, type: "point", match: "m23", now: [4, 5] },
      { at: 232, type: "point", match: "m23", now: [5, 5] },
    ],
  };
  var Fe = 240,
    jn = () => structuredClone($n),
    En = (e) => () => {
      e = (e + 1831565813) | 0;
      let t = Math.imul(e ^ (e >>> 15), 1 | e);
      return ((t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t), ((t ^ (t >>> 14)) >>> 0) / 4294967296);
    };
  function gs(e, t) {
    let n = (o) => {
        let i = Math.floor(e() * 11),
          l = i < 10 ? [11, i] : [12, 10];
        return o ? l : [l[1], l[0]];
      },
      a = e() < 0.4 ? [n(!t), n(t), n(t)] : [n(t), n(t)];
    return (a.length === 3 && e() < 0.5 && ([a[0], a[1]] = [a[1], a[0]]), a);
  }
  function Ne(e, t, n, a) {
    let o = t.a === a || (t.b !== a && n() < 0.5);
    ((t.sets = gs(n, o)),
      (t.status = "finished"),
      (t.winner = o ? t.a : t.b),
      delete t.now,
      delete t.server,
      delete t.timeout,
      delete t.cards,
      delete t.timeoutUsed,
      me(e, t));
  }
  var Sn = { 2: "final", 4: "semifinal", 8: "quarterfinal", 16: "r16", 32: "r32" };
  function Cn(e, t) {
    let n = e.groups.filter((r) => r.division === t),
      a = [],
      o = n.map((r) => r.standings.filter((f) => f.goesThrough).map((f) => f.player)),
      i = [],
      l = [];
    for (let r = 0; r < n.length; r += 2) (i.push([o[r][0], o[r + 1][1]]), l.push([o[r + 1][0], o[r][1]]));
    a.push(...i, ...l);
    let c = e.matches.length,
      u = (r, f, h, p, _) => {
        let v = {
          id: `m${++c}`,
          division: t,
          stage: r,
          a: f,
          b: h,
          table: null,
          status: "waiting",
          sets: [],
          ...(p ? { from: p } : {}),
          order: _,
        };
        return (e.matches.push(v), v);
      },
      d = a.map(([r, f], h) => u(Sn[a.length * 2], r, f, void 0, h + 1));
    for (; d.length > 1;) {
      let r = d.length,
        f = [];
      r === 2 && u("third", null, null, [`loser of ${d[0].id}`, `loser of ${d[1].id}`]);
      for (let h = 0; h < r; h += 2)
        f.push(u(Sn[r], null, null, [`winner of ${d[h].id}`, `winner of ${d[h + 1].id}`], h / 2 + 1));
      d = f;
    }
    e.divisions.find((r) => r.id === t).stage = "playoff";
  }
  var Pn = (e) => {
    ((e.progress.total = e.matches.length), (e.progress.played = e.matches.filter(C).length));
  };
  function _s(e) {
    let t = En(11),
      n = e.me.withLink;
    for (let o of e.matches) o.stage === "group" && !C(o) && Ne(e, o, t, n);
    e.groups.forEach((o) => he(e, o));
    for (let o of e.divisions) o.stage === "groups" && Cn(e, o.id);
    let a = ["r32", "r16", "quarterfinal", "semifinal", "third", "final"];
    for (let o of a) for (let i of e.matches) i.stage === o && !C(i) && Ne(e, i, t, i.a === n || i.b === n ? n : "p5");
    for (let o of e.divisions)
      if (o.stage !== "completed") {
        let i = e.matches.find((c) => c.division === o.id && c.stage === "final"),
          l = e.matches.find((c) => c.division === o.id && c.stage === "third");
        ((o.stage = "completed"), (o.places = [i.winner, i.winner === i.a ? i.b : i.a, l.winner]));
      }
    return (
      e.tables.forEach((o) => {
        o.status !== "out of service" && Object.assign(o, { status: "free", match: null, next: [] });
      }),
      (e.progress.playoffStillToCome = !1),
      Pn(e),
      (e.events = []),
      e
    );
  }
  function ys(e) {
    e.matches = e.matches
      .filter((n) => n.stage === "group")
      .map(({ id: n, division: a, stage: o, a: i, b: l, table: c, group: u }) => ({
        id: n,
        division: a,
        stage: o,
        a: i,
        b: l,
        table: c,
        group: u,
        status: "waiting",
        sets: [],
      }));
    for (let n of Object.values(e.players)) delete n.withdrawn;
    (e.tables.forEach((n) => {
      n.status !== "out of service" &&
        Object.assign(n, {
          status: "free",
          match: null,
          next: e.matches.filter((a) => a.table === n.number).map((a) => a.id),
        });
    }),
      e.groups.forEach((n) => he(e, n)),
      e.divisions.forEach((n) => {
        ((n.stage = "groups"), delete n.places);
      }));
    let t = Object.keys(e.players).length;
    return (
      (e.progress = { present: t, playing: t, played: 0, total: e.matches.length, playoffStillToCome: !0 }),
      (e.tournament.now = "08:58"),
      (e.events = []),
      e
    );
  }
  var xn = [
      "Adam",
      "Boris",
      "Cyril",
      "Daniel",
      "Emil",
      "Filip",
      "Gustáv",
      "Hugo",
      "Ivan",
      "Jakub",
      "Karol",
      "Ľubomír",
      "Marek",
      "Norbert",
      "Oskar",
      "Pavol",
    ],
    Tn = [
      "Adamčík",
      "Blaho",
      "Cibula",
      "Čech",
      "Ďurkovič",
      "Fabián",
      "Gajdoš",
      "Hudák",
      "Ivanič",
      "Javorský",
      "Kollár",
      "Ľalík",
      "Mihálik",
      "Novotný",
      "Ondruš",
      "Štefánik",
      "Urban-Vrbovský",
    ],
    Mn = ["Alena", "Beáta", "Dana", "Eva", "Hana", "Iveta", "Jana", "Lucia", "Monika", "Soňa"],
    zn = [
      "Adamčíková",
      "Benková",
      "Čechová",
      "Fabiánová",
      "Hudáková",
      "Kollárová",
      "Ľalíková",
      "Novotná",
      "Oravcová",
      "Šimonová",
      "Vrbovská",
    ];
  function bs() {
    let e = jn(),
      t = En(5);
    ((e.players = {}),
      (e.groups = []),
      (e.matches = []),
      (e.events = []),
      (e.divisions = [
        { id: "kids", name: "Deti do 18", stage: "playoff" },
        { id: "men", name: "Muži 18–35", stage: "groups" },
        { id: "women", name: "Ženy", stage: "groups" },
      ]));
    let n = [
        ["kids", 4, 4],
        ["men", 16, 4],
        ["women", 4, 5],
      ],
      a = 0,
      o = 0,
      i = {
        4: [
          [0, 3],
          [1, 2],
          [3, 2],
          [0, 1],
          [1, 3],
          [2, 0],
        ],
        5: [
          [1, 4],
          [2, 3],
          [4, 2],
          [0, 1],
          [0, 4],
          [3, 1],
          [2, 0],
          [3, 4],
          [0, 3],
          [1, 2],
        ],
      };
    for (let [r, f, h] of n)
      for (let p = 0; p < f; p++) {
        let _ = Array.from({ length: h }, () => {
            let b = `p${++a}`,
              k = r === "women" || (r === "kids" && a % 3 === 0);
            return (
              (e.players[b] = {
                name: k
                  ? `${Mn[a % Mn.length]} ${zn[(a * 7) % zn.length]}`
                  : `${xn[a % xn.length]} ${Tn[(a * 5) % Tn.length]}`,
                division: r,
              }),
              b
            );
          }),
          v = (o++ % 13) + 1,
          y = `${r}-${String.fromCharCode(65 + p)}`,
          g = {
            id: y,
            division: r,
            name: String.fromCharCode(65 + p),
            table: v,
            players: _,
            through: 2,
            standings: [],
            smallTables: [],
            final: !1,
          };
        (e.groups.push(g),
          i[h].forEach(([b, k], $) => {
            let w = {
              id: `m${e.matches.length + 1}`,
              division: r,
              stage: "group",
              a: _[b],
              b: _[k],
              table: v,
              group: y,
              status: "waiting",
              sets: [],
            };
            (e.matches.push(w), (r === "kids" || $ < i[h].length / 2) && Ne(e, w, t));
          }));
      }
    (e.groups.forEach((r) => he(e, r)), Cn(e, "kids"));
    let l = e.matches.filter((r) => r.status === "waiting" && r.stage === "group");
    e.tables = Array.from({ length: 14 }, (r, f) => ({
      number: f + 1,
      status: f === 13 ? "out of service" : "free",
      match: null,
      next: l.filter((h) => h.table === f + 1).map((h) => h.id),
    }));
    let c = (r) => e.matches.find((f) => f.id === r),
      u = e.matches.filter((r) => r.stage === "quarterfinal");
    (u.forEach((r, f) => {
      ((r.table = f + 1), e.tables[f].next.unshift(r.id));
    }),
      Ne(e, u[0], t),
      e.tables[0].next.shift());
    for (let r of e.tables.slice(1, 12)) {
      let f = c(r.next.shift());
      ((r.status = "playing"), (r.match = f.id), (f.status = "playing"), (f.server = t() < 0.5 ? "a" : "b"));
      let h = [Math.floor(t() * 7), Math.floor(t() * 7)];
      f.now = h;
      let p = { ...f, sets: [] },
        _ = 3 + Math.floor(t() * 8);
      for (; _ < Fe - 4;) {
        let v = t() < 0.5;
        if (
          ((h = [h[0] + (v ? 1 : 0), h[1] + (v ? 0 : 1)]),
          e.events.push({ at: _, type: "point", match: f.id, now: h }),
          Math.max(...h) >= 11 && Math.abs(h[0] - h[1]) > 1)
        ) {
          ((p.sets = [...p.sets, h]), (h = [0, 0]));
          let y = D(p);
          if ((_++, Math.max(...y) === 2)) {
            e.events.push({ at: _, type: "finished", match: f.id, sets: p.sets, winner: y[0] === 2 ? f.a : f.b });
            break;
          }
          e.events.push({ at: _, type: "set", match: f.id, sets: p.sets });
        }
        _ += 7 + Math.floor(t() * 7);
      }
    }
    let d = c(e.tables[0].next[0]);
    return (
      (d.status = "called"),
      (e.me.withLink = d.a),
      e.events.push(
        { at: 20, type: "started", match: d.id, table: 1, now: [0, 0] },
        { at: 100, type: "connection lost" },
        { at: 112, type: "connection back" },
      ),
      e.events.sort((r, f) => r.at - f.at),
      (e.progress = { present: 100, playing: 100, played: 0, total: 0, playoffStillToCome: !0 }),
      Pn(e),
      e
    );
  }
  var Ln = (e, t) => {
      let n = t ? bs() : jn();
      return e === "before" ? ys(n) : e === "finished" ? _s(n) : n;
    },
    Ue = class {
      constructor(t, n = !1) {
        X(this, "d", t);
        X(this, "forced", n);
        X(this, "t", 0);
        X(this, "seen", 0);
        X(this, "next", 0);
        X(this, "cut", !1);
        X(this, "lostAt", 0);
        X(this, "hold", []);
        this.cut = n;
      }
      get lost() {
        return this.cut || this.forced;
      }
      get over() {
        return this.t >= Fe;
      }
      force(t) {
        ((this.forced = t), t ? this.cut || (this.lostAt = this.t) : this.cut || this.catchUp());
      }
      catchUp() {
        let t = this.hold;
        ((this.hold = []), t.forEach((n) => at(this.d, n)), this.drain(this.t - this.seen), (this.seen = this.t));
      }
      drain(t) {
        for (let n of this.d.matches) n.timeout && (n.timeout.secondsLeft = Math.max(0, n.timeout.secondsLeft - t));
      }
      step() {
        if (this.over) return !1;
        for (
          this.t++, this.lost || ((this.seen = this.t), this.drain(1));
          this.next < this.d.events.length && this.d.events[this.next].at <= this.t;
          this.next++
        ) {
          let t = this.d.events[this.next];
          t.type === "connection lost"
            ? (this.lost || (this.lostAt = this.t), (this.cut = !0))
            : t.type === "connection back"
              ? ((this.cut = !1), this.forced || this.catchUp())
              : this.lost
                ? this.hold.push(t)
                : at(this.d, t);
        }
        return !0;
      }
    };
  var gt = () => new Set((new URLSearchParams(location.search).get("demo") ?? "").split(",").filter(Boolean)),
    Hn = () => {
      let [e, t] = location.hash.slice(1).split("?");
      return {
        path: e
          .split("/")
          .filter(Boolean)
          .map((n) => {
            try {
              return decodeURIComponent(n);
            } catch {
              return n;
            }
          }),
        query: new URLSearchParams(t),
      };
    },
    qn = "turnaj-sledovani",
    vs = () => {
      try {
        return JSON.parse(localStorage.getItem(qn) ?? "[]");
      } catch {
        return [];
      }
    };
  function An() {
    let e = gt(),
      t = e.has("pred") ? "before" : e.has("koniec") ? "finished" : "live",
      n = new Ue(Ln(t, e.has("100")), !1),
      a = Number([...e].find((o) => o.startsWith("od-"))?.slice(3) ?? 0);
    for (; n.t < Math.min(a, Fe) && n.step(););
    return (e.has("bez-spojenia") && (n.force(!0), (n.lostAt = n.t)), n);
  }
  var Dn = (e, t, n = !1) => {
    let [a, o] = e.split(":").map(Number),
      i = a * 3600 + o * 60 + t,
      l = (c) => String(c).padStart(2, "0");
    return `${Math.floor(i / 3600)}:${l(Math.floor(i / 60) % 60)}${n ? ":" + l(i % 60) : ""}`;
  };
  function ws() {
    let [e, t] = I(gt),
      [n, a] = I(Hn),
      [, o] = I(0),
      [i, l] = I(vs),
      [c, u] = I({ on: gt().has("chyba"), busy: !1, tries: 0 }),
      d = T(void 0);
    d.current ??= An();
    let r = T(new Set());
    Q(() => {
      let w = () => {
        a(Hn());
      };
      return (addEventListener("hashchange", w), () => removeEventListener("hashchange", w));
    }, []);
    let f = n.path.slice(0, 2).join("/"),
      h = T(f);
    (Q(() => {
      history.scrollRestoration = "manual";
      let w = 0,
        S = () => {
          (clearTimeout(w),
            (w = window.setTimeout(() => history.replaceState({ ...history.state, y: scrollY }, ""), 80)));
        },
        x = (A) => {
          A.target.closest?.('a[href^="#"]') &&
            (clearTimeout(w), history.replaceState({ ...history.state, y: scrollY }, ""));
        };
      (addEventListener("scroll", S, { passive: !0 }), addEventListener("click", x, !0));
      let z = history.state?.y;
      return (
        z && document.fonts.ready.then(() => scrollTo(0, z)),
        () => {
          (removeEventListener("scroll", S), removeEventListener("click", x, !0));
        }
      );
    }, []),
      B(() => {
        if (h.current === f) return;
        h.current = f;
        let w = history.state?.y;
        if (w !== void 0) scrollTo(0, w);
        else {
          let S = document.querySelector(".demo").getBoundingClientRect().bottom + scrollY;
          scrollY > S && scrollTo(0, S);
        }
        if (document.activeElement === document.body) {
          let S = document.querySelector("main h1");
          S && ((S.tabIndex = -1), S.focus({ preventScroll: !0 }));
        }
      }, [f]));
    let p = e.has("stoj") || e.has("pred") || e.has("koniec");
    Q(() => {
      if (p || c.on) return;
      let w = setInterval(() => {
        document.hidden || (d.current.step(), o((S) => S + 1));
      }, 1e3);
      return () => clearInterval(w);
    }, [p, c.on, e]);
    let _ = (w, S = !0) => {
        let x = [...w].join(",");
        (history.replaceState(null, "", `${location.pathname}${x ? `?demo=${x}` : ""}${location.hash}`),
          S && ((d.current = An()), r.current.clear(), u({ on: w.has("chyba"), busy: !1, tries: 0 })),
          t(w),
          o((z) => z + 1));
      },
      v = d.current,
      y = v.d;
    y.tables.forEach((w) => {
      (w.match || w.next.length) && r.current.add(w.number);
    });
    let g = e.has("bez-odkazu") ? null : y.me.withLink,
      b = e.has("pred") ? "before" : e.has("koniec") ? "finished" : "live",
      k = {
        d: y,
        me: g,
        follow: i,
        lost: v.lost ? Dn(y.tournament.now, v.lostAt, !0) : null,
        clock: Dn(y.tournament.now, v.t),
        over: v.over && b === "live",
        kind: b,
        path: n.path,
        query: n.query,
        tall: r.current,
        toggle: (w) => {
          let S = i.includes(w) ? i.filter((x) => x !== w) : [...i, w];
          l(S);
          try {
            localStorage.setItem(qn, JSON.stringify(S));
          } catch {}
        },
      },
      $ = g && !c.on ? K(y, g, !0) : null;
    return (
      Q(() => {
        document.title =
          $?.match?.status === "called" ? `${$.h} | ${y.tournament.name}` : `${y.tournament.name}: stolný tenis naživo`;
      }),
      s(j, {
        children: [
          s(ks, { w: e, go: _, p: v }),
          c.on
            ? s(kn, {
                busy: c.busy,
                tries: c.tries,
                again: () => {
                  (u({ ...c, busy: !0 }),
                    setTimeout(() => {
                      let w = new Set(e);
                      (w.delete("chyba"), _(w));
                    }, 1400));
                },
              })
            : s(wn, { v: k }),
        ],
      })
    );
  }
  function ks({ w: e, go: t, p: n }) {
    let a = (l, ...c) => {
        let u = new Set([...e].filter((d) => !c.includes(d) && !d.startsWith("od-") && d !== "stoj"));
        return (l && u.add(l), u);
      },
      o = e.has("pred") ? "pred" : e.has("koniec") ? "koniec" : "",
      i = ({ on: l, f: c, c: u }) => s("button", { type: "button", "aria-pressed": l, onClick: c, children: u });
    return s("aside", {
      class: "demo",
      "aria-label": "Ukážka",
      children: [
        s("details", {
          children: [
            s("summary", {
              children: [
                s("span", { children: "Ukážka, údaje sú vymyslené" }),
                s("span", {
                  children: o
                    ? ""
                    : n.over
                      ? "dohrala"
                      : `${Math.floor(n.t / 60)}:${String(n.t % 60).padStart(2, "0")} zo 4:00`,
                }),
              ],
            }),
            s("div", {
              children: [
                s("p", {
                  children: [
                    s(i, { on: !e.has("bez-odkazu"), c: "S osobným odkazom", f: () => t(a(null, "bez-odkazu"), !1) }),
                    s(i, { on: e.has("bez-odkazu"), c: "Bez odkazu", f: () => t(a("bez-odkazu"), !1) }),
                  ],
                }),
                s("p", {
                  children: [
                    s(i, { on: o === "", c: "Počas turnaja", f: () => t(a(null, "pred", "koniec")) }),
                    s(i, { on: o === "pred", c: "Pred prvým zápasom", f: () => t(a("pred", "koniec")) }),
                    s(i, { on: o === "koniec", c: "Všetko odohrané", f: () => t(a("koniec", "pred")) }),
                  ],
                }),
                s("p", {
                  children: [
                    s(i, {
                      on: e.has("bez-spojenia"),
                      c: "Bez spojenia",
                      f: () => {
                        let l = !e.has("bez-spojenia");
                        (n.force(l),
                          t(
                            l ? new Set([...e, "bez-spojenia"]) : new Set([...e].filter((c) => c !== "bez-spojenia")),
                            !1,
                          ));
                      },
                    }),
                    s(i, {
                      on: e.has("chyba"),
                      c: "Načítanie zlyhá",
                      f: () => t(e.has("chyba") ? a(null, "chyba") : a("chyba")),
                    }),
                  ],
                }),
                s("p", {
                  children: [
                    s(i, { on: !e.has("100"), c: "28 hráčov", f: () => t(a(null, "100")) }),
                    s(i, { on: e.has("100"), c: "100 hráčov", f: () => t(a("100")) }),
                  ],
                }),
              ],
            }),
          ],
        }),
        s("button", { type: "button", onClick: () => t(a(null)), children: "Začať znova" }),
      ],
    });
  }
  var We = document.getElementById("app"),
    _t = () => {
      We.classList.contains("ready") || ((We.textContent = ""), We.classList.add("ready"), Et(s(ws, {}), We));
    };
  Promise.all(["700 1em Archivo", "800 2em Archivo"].map((e) => document.fonts.load(e, "Matej ďčľťž 1"))).then(_t, _t);
  setTimeout(_t, 700);
})();
