"use strict";
(() => {
  var Te,
    H,
    ht,
    ln,
    ie,
    ct,
    gt,
    bt,
    Ne,
    ve,
    fe,
    _t,
    Re,
    De,
    Le,
    pn,
    Se = {},
    xe = [],
    un = /acit|ex(?:s|g|n|p|$)|rph|grid|ows|mnc|ntw|ine[ch]|zoo|^ord|itera/i,
    $e = Array.isArray;
  function Q(e, t) {
    for (var n in t) e[n] = t[n];
    return e;
  }
  function Oe(e) {
    e && e.parentNode && e.parentNode.removeChild(e);
  }
  function cn(e, t, n) {
    var s,
      o,
      i,
      c = {};
    for (i in t) i == "key" ? (s = t[i]) : i == "ref" ? (o = t[i]) : (c[i] = t[i]);
    if (
      (arguments.length > 2 && (c.children = arguments.length > 3 ? Te.call(arguments, 2) : n),
      typeof e == "function" && e.defaultProps != null)
    )
      for (i in e.defaultProps) c[i] === void 0 && (c[i] = e.defaultProps[i]);
    return we(e, c, s, o, null);
  }
  function we(e, t, n, s, o) {
    var i = {
      type: e,
      props: t,
      key: n,
      ref: s,
      __k: null,
      __: null,
      __b: 0,
      __e: null,
      __c: null,
      constructor: void 0,
      __v: o ?? ++ht,
      __i: -1,
      __u: 0,
    };
    return (o == null && H.vnode != null && H.vnode(i), i);
  }
  function U(e) {
    return e.children;
  }
  function ke(e, t) {
    ((this.props = e), (this.context = t));
  }
  function oe(e, t) {
    if (t == null) return e.__ ? oe(e.__, e.__i + 1) : null;
    for (var n; t < e.__k.length; t++) if ((n = e.__k[t]) != null && n.__e != null) return n.__e;
    return typeof e.type == "function" ? oe(e) : null;
  }
  function dn(e) {
    if (e.__P && e.__d) {
      var t = e.__v,
        n = t.__e,
        s = [],
        o = [],
        i = Q({}, t);
      ((i.__v = t.__v + 1),
        H.vnode && H.vnode(i),
        Ue(e.__P, i, t, e.__n, e.__P.namespaceURI, 32 & t.__u ? [n] : null, s, n ?? oe(t), !!(32 & t.__u), o),
        (i.__v = t.__v),
        (i.__.__k[i.__i] = i),
        St(s, i, o),
        (t.__e = t.__ = null),
        i.__e != n && yt(i));
    }
  }
  function yt(e) {
    if ((e = e.__) != null && e.__c != null)
      return (
        (e.__e = e.__c.base = null),
        e.__k.some(function (t) {
          if (t != null && t.__e != null) return (e.__e = e.__c.base = t.__e);
        }),
        yt(e)
      );
  }
  function dt(e) {
    ((!e.__d && (e.__d = !0) && ie.push(e) && !Me.__r++) || ct != H.debounceRendering) &&
      ((ct = H.debounceRendering) || gt)(Me);
  }
  function Me() {
    try {
      for (var e, t = 1; ie.length;) (ie.length > t && ie.sort(bt), (e = ie.shift()), (t = ie.length), dn(e));
    } finally {
      ie.length = Me.__r = 0;
    }
  }
  function vt(e, t, n, s, o, i, c, l, p, r, u) {
    var b,
      d,
      h,
      g,
      x,
      v,
      M = (s && s.__k) || xe,
      S = t.length;
    for (p = mn(n, t, M, p, S), b = 0; b < S; b++)
      (h = n.__k[b]) != null &&
        ((d = (h.__i != -1 && M[h.__i]) || Se),
        (h.__i = b),
        (v = Ue(e, h, d, o, i, c, l, p, r, u)),
        (g = h.__e),
        h.ref && d.ref != h.ref && (d.ref && We(d.ref, null, h), u.push(h.ref, h.__c || g, h)),
        x == null && g != null && (x = g),
        4 & h.__u
          ? ((p = wt(h, p, e)), d.__e && (d.__e = null))
          : typeof h.type == "function" && v !== void 0
            ? (p = v)
            : g && (p = g.nextSibling),
        (h.__u &= -7));
    return ((n.__e = x), p);
  }
  function mn(e, t, n, s, o) {
    var i,
      c,
      l,
      p,
      r,
      u = n.length,
      b = u,
      d = 0;
    for (e.__k = new Array(o), i = 0; i < o; i++)
      (c = t[i]) != null && typeof c != "boolean" && typeof c != "function"
        ? (typeof c == "string" || typeof c == "number" || typeof c == "bigint" || c.constructor == String
            ? (c = e.__k[i] = we(null, c, null, null, null))
            : $e(c)
              ? (c = e.__k[i] = we(U, { children: c }, null, null, null))
              : c.constructor === void 0 && c.__b > 0
                ? (c = e.__k[i] = we(c.type, c.props, c.key, c.ref ? c.ref : null, c.__v))
                : (e.__k[i] = c),
          (p = i + d),
          (c.__ = e),
          (c.__b = e.__b + 1),
          (l = null),
          (r = c.__i = fn(c, n, p, b)) != -1 && (b--, (l = n[r]) && (l.__u |= 2)),
          l == null || l.__v == null
            ? (r == -1 && (o > u ? d-- : o < u && d++), typeof c.type != "function" && (c.__u |= 4))
            : r != p && (r == p - 1 ? d-- : r == p + 1 ? d++ : (r > p ? d-- : d++, (c.__u |= 4))))
        : (e.__k[i] = null);
    if (b) for (i = 0; i < u; i++) (l = n[i]) != null && !(2 & l.__u) && (l.__e == s && (s = oe(l)), Mt(l, l));
    return s;
  }
  function wt(e, t, n) {
    var s, o;
    if (typeof e.type == "function") {
      for (s = e.__k, o = 0; s && o < s.length; o++) s[o] && ((s[o].__ = e), (t = wt(s[o], t, n)));
      return t;
    }
    e.__e != t && (t && e.type && !t.parentNode && (t = oe(e)), (t = n.insertBefore(e.__e, t || null)));
    do t = t && t.nextSibling;
    while (t != null && t.nodeType == 8);
    return t;
  }
  function fn(e, t, n, s) {
    var o,
      i,
      c,
      l = e.key,
      p = e.type,
      r = t[n],
      u = r != null && (2 & r.__u) == 0;
    if ((r === null && l == null) || (u && l == r.key && p == r.type)) return n;
    if (s > (u ? 1 : 0)) {
      for (o = n - 1, i = n + 1; o >= 0 || i < t.length;)
        if ((r = t[(c = o >= 0 ? o-- : i++)]) != null && !(2 & r.__u) && l == r.key && p == r.type) return c;
    }
    return -1;
  }
  function mt(e, t, n) {
    t[0] == "-"
      ? e.setProperty(t, n ?? "")
      : (e[t] = n == null ? "" : typeof n != "number" || un.test(t) ? n : n + "px");
  }
  function ye(e, t, n, s, o) {
    var i, c;
    e: if (t == "style")
      if (typeof n == "string") e.style.cssText = n;
      else {
        if ((typeof s == "string" && (e.style.cssText = s = ""), s)) for (t in s) (n && t in n) || mt(e.style, t, "");
        if (n) for (t in n) (s && n[t] == s[t]) || mt(e.style, t, n[t]);
      }
    else if (t[0] == "o" && t[1] == "n")
      ((i = t != (t = t.replace(_t, "$1"))),
        (c = t.toLowerCase()),
        (t = c in e || t == "onFocusOut" || t == "onFocusIn" ? c.slice(2) : t.slice(2)),
        e.l || (e.l = {}),
        (e.l[t + i] = n),
        n
          ? s
            ? (n[fe] = s[fe])
            : ((n[fe] = Re), e.addEventListener(t, i ? Le : De, i))
          : e.removeEventListener(t, i ? Le : De, i));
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
          e[t] = n ?? "";
          break e;
        } catch {}
      typeof n == "function" ||
        (n == null || (n === !1 && t[4] != "-")
          ? e.removeAttribute(t)
          : e.setAttribute(t, t == "popover" && n == 1 ? "" : n));
    }
  }
  function ft(e) {
    return function (t) {
      if (this.l) {
        var n = this.l[t.type + e];
        if (t[ve] == null) t[ve] = Re++;
        else if (t[ve] < n[fe]) return;
        return n(H.event ? H.event(t) : t);
      }
    };
  }
  function Ue(e, t, n, s, o, i, c, l, p, r) {
    var u,
      b,
      d,
      h,
      g,
      x,
      v,
      M,
      S,
      q,
      j,
      $,
      E,
      B,
      m,
      _,
      w = t.type;
    if (t.constructor !== void 0) return null;
    (128 & n.__u && ((p = !!(32 & n.__u)), (i = [(l = t.__e = n.__e)])), (u = H.__b) && u(t));
    e: if (typeof w == "function") {
      b = c.length;
      try {
        if (
          ((S = t.props),
          (q = w.prototype && w.prototype.render),
          (j = (u = w.contextType) && s[u.__c]),
          ($ = u ? (j ? j.props.value : u.__) : s),
          n.__c
            ? (M = (d = t.__c = n.__c).__ = d.__E)
            : (q ? (t.__c = d = new w(S, $)) : ((t.__c = d = new ke(S, $)), (d.constructor = w), (d.render = gn)),
              j && j.sub(d),
              d.state || (d.state = {}),
              (d.__n = s),
              (h = d.__d = !0),
              (d.__h = []),
              (d._sb = [])),
          q && d.__s == null && (d.__s = d.state),
          q &&
            w.getDerivedStateFromProps != null &&
            (d.__s == d.state && (d.__s = Q({}, d.__s)), Q(d.__s, w.getDerivedStateFromProps(S, d.__s))),
          (g = d.props),
          (x = d.state),
          (d.__v = t),
          h)
        )
          (q && w.getDerivedStateFromProps == null && d.componentWillMount != null && d.componentWillMount(),
            q && d.componentDidMount != null && d.__h.push(d.componentDidMount));
        else {
          if (
            (q &&
              w.getDerivedStateFromProps == null &&
              S !== g &&
              d.componentWillReceiveProps != null &&
              d.componentWillReceiveProps(S, $),
            t.__v == n.__v ||
              (!d.__e && d.shouldComponentUpdate != null && d.shouldComponentUpdate(S, d.__s, $) === !1))
          ) {
            (t.__v != n.__v && ((d.props = S), (d.state = d.__s), (d.__d = !1)),
              (t.__e = n.__e),
              (t.__k = n.__k),
              t.__k.some(function (k) {
                k && (k.__ = t);
              }),
              xe.push.apply(d.__h, d._sb),
              (d._sb = []),
              d.__h.length && c.push(d),
              (l = oe(n)));
            break e;
          }
          (d.componentWillUpdate != null && d.componentWillUpdate(S, d.__s, $),
            q &&
              d.componentDidUpdate != null &&
              d.__h.push(function () {
                d.componentDidUpdate(g, x, v);
              }));
        }
        if (((d.context = $), (d.props = S), (d.__P = e), (d.__e = !1), (E = H.__r), (B = 0), q))
          ((d.state = d.__s),
            (d.__d = !1),
            E && E(t),
            (u = d.render(d.props, d.state, d.context)),
            xe.push.apply(d.__h, d._sb),
            (d._sb = []));
        else
          do ((d.__d = !1), E && E(t), (u = d.render(d.props, d.state, d.context)), (d.state = d.__s));
          while (d.__d && ++B < 25);
        ((d.state = d.__s),
          d.getChildContext != null && (s = Q(Q({}, s), d.getChildContext())),
          q && !h && d.getSnapshotBeforeUpdate != null && (v = d.getSnapshotBeforeUpdate(g, x)),
          (m = u != null && u.type === U && u.key == null ? xt(u.props.children) : u),
          (l = vt(e, $e(m) ? m : [m], t, n, s, o, i, c, l, p, r)),
          (d.base = t.__e),
          (t.__u &= -161),
          d.__h.length && c.push(d),
          M && (d.__E = d.__ = null));
      } catch (k) {
        if (((c.length = b), (t.__v = null), p || i != null)) {
          if (k.then) {
            for (t.__u |= p ? 160 : 128; l && l.nodeType == 8 && l.nextSibling;) l = l.nextSibling;
            (i != null && (i[i.indexOf(l)] = null), (t.__e = l));
          } else if (i != null) for (_ = i.length; _--;) Oe(i[_]);
        } else t.__e = n.__e;
        (t.__k == null && (t.__k = n.__k || []), k.then || kt(t), H.__e(k, t, n));
      }
    } else
      i == null && t.__v == n.__v
        ? ((t.__k = n.__k), (t.__e = n.__e))
        : (l = t.__e = hn(n.__e, t, n, s, o, i, c, p, r));
    return ((u = H.diffed) && u(t), 128 & t.__u ? void 0 : l);
  }
  function kt(e) {
    e && (e.__c && (e.__c.__e = !0), e.__k && e.__k.some(kt));
  }
  function St(e, t, n) {
    for (var s = 0; s < n.length; s++) We(n[s], n[++s], n[++s]);
    (H.__c && H.__c(t, e),
      e.some(function (o) {
        try {
          ((e = o.__h),
            (o.__h = []),
            e.some(function (i) {
              i.call(o);
            }));
        } catch (i) {
          H.__e(i, o.__v);
        }
      }));
  }
  function xt(e) {
    return typeof e != "object" || e == null || e.__b > 0
      ? e
      : $e(e)
        ? e.map(xt)
        : e.constructor !== void 0
          ? null
          : Q({}, e);
  }
  function hn(e, t, n, s, o, i, c, l, p) {
    var r,
      u,
      b,
      d,
      h,
      g,
      x,
      v = n.props || Se,
      M = t.props,
      S = t.type;
    if (
      (S == "svg"
        ? (o = "http://www.w3.org/2000/svg")
        : S == "math"
          ? (o = "http://www.w3.org/1998/Math/MathML")
          : o || (o = "http://www.w3.org/1999/xhtml"),
      i != null)
    ) {
      for (r = 0; r < i.length; r++)
        if ((h = i[r]) && "setAttribute" in h == !!S && (S ? h.localName == S : h.nodeType == 3)) {
          ((e = h), (i[r] = null));
          break;
        }
    }
    if (e == null) {
      if (S == null) return document.createTextNode(M);
      ((e = document.createElementNS(o, S, M.is && M)), l && (H.__m && H.__m(t, i), (l = !1)), (i = null));
    }
    if (S == null) v === M || (l && e.data == M) || (e.data = M);
    else {
      if (((i = S == "textarea" && M.defaultValue != null ? null : i && Te.call(e.childNodes)), !l && i != null))
        for (v = {}, r = 0; r < e.attributes.length; r++) v[(h = e.attributes[r]).name] = h.value;
      for (r in v)
        ((h = v[r]),
          r == "dangerouslySetInnerHTML"
            ? (b = h)
            : r == "children" ||
              r in M ||
              (r == "value" && "defaultValue" in M) ||
              (r == "checked" && "defaultChecked" in M) ||
              ye(e, r, null, h, o));
      for (r in M)
        ((h = M[r]),
          r == "children"
            ? (d = h)
            : r == "dangerouslySetInnerHTML"
              ? (u = h)
              : r == "value"
                ? (g = h)
                : r == "checked"
                  ? (x = h)
                  : (l && typeof h != "function") || v[r] === h || ye(e, r, h, v[r], o));
      if (u) (l || (b && (u.__html == b.__html || u.__html == e.innerHTML)) || (e.innerHTML = u.__html), (t.__k = []));
      else if (
        (b && (e.innerHTML = ""),
        vt(
          t.type == "template" ? e.content : e,
          $e(d) ? d : [d],
          t,
          n,
          s,
          S == "foreignObject" ? "http://www.w3.org/1999/xhtml" : o,
          i,
          c,
          i ? i[0] : n.__k && oe(n, 0),
          l,
          p,
        ),
        i != null)
      )
        for (r = i.length; r--;) Oe(i[r]);
      (l && S != "textarea") ||
        ((r = "value"),
        S == "progress" && g == null
          ? e.removeAttribute("value")
          : g != null &&
            (g !== e[r] || (S == "progress" && !g) || (S == "option" && g != v[r])) &&
            ye(e, r, g, v[r], o),
        (r = "checked"),
        x != null && x != e[r] && ye(e, r, x, v[r], o));
    }
    return e;
  }
  function We(e, t, n) {
    try {
      if (typeof e == "function") {
        var s = typeof e.__u == "function";
        (s && e.__u(), (s && t == null) || (e.__u = e(t)));
      } else e.current = t;
    } catch (o) {
      H.__e(o, n);
    }
  }
  function Mt(e, t, n) {
    var s, o;
    if (
      (H.unmount && H.unmount(e),
      (s = e.ref) && ((s.current && s.current != e.__e) || We(s, null, t)),
      (s = e.__c) != null)
    ) {
      if (s.componentWillUnmount)
        try {
          s.componentWillUnmount();
        } catch (i) {
          H.__e(i, t);
        }
      s.base = s.__P = s.__n = null;
    }
    if ((s = e.__k)) for (o = 0; o < s.length; o++) s[o] && Mt(s[o], t, n || typeof e.type != "function");
    (n || Oe(e.__e), (e.__c = e.__ = e.__e = void 0));
  }
  function gn(e, t, n) {
    return this.constructor(e, n);
  }
  function Tt(e, t, n) {
    var s, o, i, c;
    (t == document && (t = document.documentElement),
      H.__ && H.__(e, t),
      (o = (s = typeof n == "function") ? null : (n && n.__k) || t.__k),
      (i = []),
      (c = []),
      Ue(
        t,
        (e = ((!s && n) || t).__k = cn(U, null, [e])),
        o || Se,
        Se,
        t.namespaceURI,
        !s && n ? [n] : o ? null : t.firstChild ? Te.call(t.childNodes) : null,
        i,
        !s && n ? n : o ? o.__e : t.firstChild,
        s,
        c,
      ),
      St(i, e, c),
      (e.props.children = null));
  }
  ((Te = xe.slice),
    (H = {
      __e: function (e, t, n, s) {
        for (var o, i, c; (t = t.__);)
          if ((o = t.__c) && !o.__)
            try {
              if (
                ((i = o.constructor) &&
                  i.getDerivedStateFromError != null &&
                  (o.setState(i.getDerivedStateFromError(e)), (c = o.__d)),
                o.componentDidCatch != null && (o.componentDidCatch(e, s || {}), (c = o.__d)),
                c)
              )
                return (o.__E = o);
            } catch (l) {
              e = l;
            }
        throw e;
      },
    }),
    (ht = 0),
    (ln = function (e) {
      return e != null && e.constructor === void 0;
    }),
    (ke.prototype.setState = function (e, t) {
      var n;
      ((n = this.__s != null && this.__s != this.state ? this.__s : (this.__s = Q({}, this.state))),
        typeof e == "function" && (e = e(Q({}, n), this.props)),
        e && Q(n, e),
        e != null && this.__v && (t && this._sb.push(t), dt(this)));
    }),
    (ke.prototype.forceUpdate = function (e) {
      this.__v && ((this.__e = !0), e && this.__h.push(e), dt(this));
    }),
    (ke.prototype.render = U),
    (ie = []),
    (gt = typeof Promise == "function" ? Promise.prototype.then.bind(Promise.resolve()) : setTimeout),
    (bt = function (e, t) {
      return e.__v.__b - t.__v.__b;
    }),
    (Me.__r = 0),
    (Ne = Math.random().toString(8)),
    (ve = "__d" + Ne),
    (fe = "__a" + Ne),
    (_t = /(PointerCapture)$|Capture$/i),
    (Re = 0),
    (De = ft(!1)),
    (Le = ft(!0)),
    (pn = 0));
  var ue,
    N,
    Fe,
    $t,
    Pe = 0,
    jt = [],
    L = H,
    zt = L.__b,
    Pt = L.__r,
    At = L.diffed,
    Ct = L.__c,
    Et = L.unmount,
    Ht = L.__;
  function Ae(e, t) {
    (L.__h && L.__h(N, e, Pe || t), (Pe = 0));
    var n = N.__H || (N.__H = { __: [], __h: [] });
    return (e >= n.__.length && n.__.push({}), n.__[e]);
  }
  function Ce(e) {
    return ((Pe = 1), bn(Bt, e));
  }
  function bn(e, t, n) {
    var s = Ae(ue++, 2);
    if (
      ((s.t = e),
      !s.__c &&
        ((s.__ = [
          n ? n(t) : Bt(void 0, t),
          function (l) {
            var p = s.__N ? s.__N[0] : s.__[0],
              r = s.t(p, l);
            p !== r && ((s.__N = [r, s.__[1]]), s.__c.setState({}));
          },
        ]),
        (s.__c = N),
        !N.__f))
    ) {
      var o = function (l, p, r) {
        if (!s.__c.__H) return !0;
        var u = !1,
          b = s.__c.props !== l;
        if (
          (s.__c.__H.__.some(function (h) {
            if (h.__N) {
              u = !0;
              var g = h.__[0];
              ((h.__ = h.__N), (h.__N = void 0), g !== h.__[0] && (b = !0));
            }
          }),
          i)
        ) {
          var d = i.call(this, l, p, r);
          return u ? d || b : d;
        }
        return !u || b;
      };
      N.__f = !0;
      var i = N.shouldComponentUpdate,
        c = N.componentWillUpdate;
      ((N.componentWillUpdate = function (l, p, r) {
        if (this.__e) {
          var u = i;
          ((i = void 0), o(l, p, r), (i = u));
        }
        c && c.call(this, l, p, r);
      }),
        (N.shouldComponentUpdate = o));
    }
    return s.__N || s.__;
  }
  function Ve(e, t) {
    var n = Ae(ue++, 3);
    !L.__s && Ie(n.__H, t) && ((n.__ = e), (n.u = t), N.__H.__h.push(n));
  }
  function Z(e, t) {
    var n = Ae(ue++, 4);
    !L.__s && Ie(n.__H, t) && ((n.__ = e), (n.u = t), N.__h.push(n));
  }
  function R(e) {
    return (
      (Pe = 5),
      Ee(function () {
        return { current: e };
      }, [])
    );
  }
  function Ee(e, t) {
    var n = Ae(ue++, 7);
    return (Ie(n.__H, t) && ((n.__ = e()), (n.__H = t), (n.__h = e)), n.__);
  }
  function _n() {
    for (var e; (e = jt.shift());) {
      var t = e.__H;
      if (e.__P && t)
        try {
          (t.__h.some(ze), t.__h.some(Ge), (t.__h = []));
        } catch (n) {
          ((t.__h = []), L.__e(n, e.__v));
        }
    }
  }
  ((L.__b = function (e) {
    ((N = null), zt && zt(e));
  }),
    (L.__ = function (e, t) {
      (e && t.__k && t.__k.__m && (e.__m = t.__k.__m), Ht && Ht(e, t));
    }),
    (L.__r = function (e) {
      (Pt && Pt(e), (ue = 0));
      var t = (N = e.__c).__H;
      (t &&
        (Fe === N
          ? ((t.__h = []),
            (N.__h = []),
            t.__.some(function (n) {
              (n.__N && (n.__ = n.__N), (n.u = n.__N = void 0));
            }))
          : (t.__h.some(ze), t.__h.some(Ge), (t.__h = []), (ue = 0))),
        (Fe = N));
    }),
    (L.diffed = function (e) {
      At && At(e);
      var t = e.__c;
      (t &&
        t.__H &&
        (t.__H.__h.length &&
          ((jt.push(t) !== 1 && $t === L.requestAnimationFrame) || (($t = L.requestAnimationFrame) || yn)(_n)),
        t.__H.__.some(function (n) {
          n.u && ((n.__H = n.u), (n.u = void 0));
        })),
        (Fe = N = null));
    }),
    (L.__c = function (e, t) {
      (t.some(function (n) {
        try {
          (n.__h.some(ze),
            (n.__h = n.__h.filter(function (s) {
              return !s.__ || Ge(s);
            })));
        } catch (s) {
          (t.some(function (o) {
            o.__h && (o.__h = []);
          }),
            (t = []),
            L.__e(s, n.__v));
        }
      }),
        Ct && Ct(e, t));
    }),
    (L.unmount = function (e) {
      Et && Et(e);
      var t,
        n = e.__c;
      n &&
        n.__H &&
        (n.__H.__.some(function (s) {
          try {
            ze(s);
          } catch (o) {
            t = o;
          }
        }),
        (n.__H = void 0),
        t && L.__e(t, n.__v));
    }));
  var qt = typeof requestAnimationFrame == "function";
  function yn(e) {
    var t,
      n = function () {
        (clearTimeout(s), qt && cancelAnimationFrame(t), setTimeout(e));
      },
      s = setTimeout(n, 35);
    qt && (t = requestAnimationFrame(n));
  }
  function ze(e) {
    var t = N,
      n = e.__c;
    (typeof n == "function" && ((e.__c = void 0), n()), (N = t));
  }
  function Ge(e) {
    var t = N;
    ((e.__c = e.__()), (N = t));
  }
  function Ie(e, t) {
    return (
      !e ||
      e.length !== t.length ||
      t.some(function (n, s) {
        return n !== e[s];
      })
    );
  }
  function Bt(e, t) {
    return typeof t == "function" ? t(e) : t;
  }
  var Nt = {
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
        referee: "Oskar",
        setSeconds: 331,
        matchSeconds: 905,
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
        referee: "Beáta",
        setSeconds: 174,
        matchSeconds: 174,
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
        referee: "Milan",
        setSeconds: 262,
        matchSeconds: 610,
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
      { at: 20, type: "started", match: "m34", table: 1, now: [0, 0], referee: "Jana" },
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
    timing: {
      note: "Seconds. How long each part is on before the next one comes.",
      tables: 120,
      whenTablesNeedTwoTurns: 15,
      standings: 20,
      bracket: 40,
      tryAgainWithoutConnection: 3,
    },
    moreTables: {
      note: "Only for the state with ten tables. These people are not in the tournament above.",
      division: "Muži 36–65",
      tables: [
        {
          number: 7,
          status: "playing",
          match: {
            group: "A",
            a: "Štefan Kučera",
            b: "Rastislav Gajdoš",
            sets: [[11, 9]],
            now: [4, 6],
            server: "b",
            referee: "Tamara",
            setSeconds: 140,
            matchSeconds: 455,
          },
          next: [{ group: "A", a: "Ľubomír Švec", b: "Tibor Nemec" }],
        },
        {
          number: 8,
          status: "playing",
          match: {
            group: "B",
            a: "Bohuslav Hrivňák",
            b: "Ctibor Ďurkovič",
            sets: [
              [12, 14],
              [11, 3],
            ],
            now: [0, 1],
            server: "a",
            referee: "Oto",
            setSeconds: 12,
            matchSeconds: 720,
          },
          next: [],
        },
        {
          number: 9,
          status: "free",
          match: null,
          called: !0,
          next: [
            { group: "C", a: "Vojtech Hrabovec", b: "Ján Záhradník-Podhorský" },
            { group: "C", a: "Emil Šebo", b: "Vojtech Hrabovec" },
            { group: "C", a: "Ján Záhradník-Podhorský", b: "Emil Šebo" },
          ],
        },
        { number: 10, status: "free", match: null, next: [] },
      ],
    },
    before: {
      note: "Before the first match: nothing is drawn, every table is free but 6.",
      now: "09:05",
      progress: { present: 21, playing: 0, played: 0, total: 0 },
      tables: [
        { number: 1, status: "free", match: null, next: [] },
        { number: 2, status: "free", match: null, next: [] },
        { number: 3, status: "free", match: null, next: [] },
        { number: 4, status: "free", match: null, next: [] },
        { number: 5, status: "free", match: null, next: [] },
        { number: 6, status: "out of service", match: null, next: [] },
      ],
    },
    playoffs: {
      note: "The men's quarter-finals. The children are finished, the women too.",
      now: "15:20",
      progress: { present: 28, playing: 28, played: 52, total: 58 },
      divisions: [
        { id: "kids", stage: "completed", places: ["p5", "p1", "p2"] },
        { id: "men", stage: "playoff" },
        { id: "women", stage: "completed", places: ["p25", "p26", "p27"] },
      ],
      tables: [
        { number: 1, status: "free", match: null, next: ["m55"] },
        { number: 2, status: "free", match: null, next: [] },
        { number: 3, status: "playing", match: "m53", next: [] },
        { number: 4, status: "free", match: null, next: ["m54"] },
        { number: 5, status: "free", match: null, next: [] },
        { number: 6, status: "out of service", match: null, next: [] },
      ],
      matches: [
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
          status: "finished",
          sets: [
            [11, 9],
            [8, 11],
            [11, 4],
          ],
          order: 2,
          winner: "p5",
        },
        {
          id: "m49",
          division: "kids",
          stage: "third",
          a: "p7",
          b: "p2",
          status: "finished",
          sets: [
            [11, 9],
            [5, 11],
            [8, 11],
          ],
          winner: "p2",
        },
        {
          id: "m50",
          division: "kids",
          stage: "final",
          a: "p1",
          b: "p5",
          status: "finished",
          sets: [
            [9, 11],
            [11, 8],
            [12, 14],
          ],
          winner: "p5",
        },
        {
          id: "m51",
          division: "men",
          stage: "quarterfinal",
          a: "p11",
          b: "p15",
          status: "finished",
          sets: [
            [11, 7],
            [11, 9],
          ],
          order: 1,
          winner: "p11",
        },
        {
          id: "m52",
          division: "men",
          stage: "quarterfinal",
          a: "p18",
          b: "p22",
          status: "finished",
          sets: [
            [8, 11],
            [11, 6],
            [11, 9],
          ],
          order: 2,
          winner: "p18",
        },
        {
          id: "m53",
          division: "men",
          stage: "quarterfinal",
          a: "p14",
          b: "p9",
          status: "playing",
          sets: [[11, 7]],
          order: 3,
          table: 3,
          now: [6, 4],
          server: "b",
          referee: "Oskar",
          setSeconds: 205,
          matchSeconds: 498,
        },
        {
          id: "m54",
          division: "men",
          stage: "quarterfinal",
          a: "p21",
          b: "p17",
          status: "called",
          sets: [],
          order: 4,
          table: 4,
        },
        {
          id: "m55",
          division: "men",
          stage: "semifinal",
          order: 1,
          from: ["winner of m51", "winner of m52"],
          a: "p11",
          b: "p18",
          status: "called",
          sets: [],
          table: 1,
        },
        {
          id: "m56",
          division: "men",
          stage: "semifinal",
          order: 2,
          from: ["winner of m53", "winner of m54"],
          a: null,
          b: null,
          status: "waiting",
          sets: [],
        },
        {
          id: "m57",
          division: "men",
          stage: "third",
          from: ["loser of m55", "loser of m56"],
          a: null,
          b: null,
          status: "waiting",
          sets: [],
        },
        {
          id: "m58",
          division: "men",
          stage: "final",
          from: ["winner of m55", "winner of m56"],
          a: null,
          b: null,
          status: "waiting",
          sets: [],
        },
      ],
    },
    finished: {
      note: "Everything is over.",
      now: "16:55",
      progress: { present: 28, playing: 28, played: 58, total: 58 },
      divisions: [
        { id: "kids", stage: "completed", places: ["p5", "p1", "p2"] },
        { id: "men", stage: "completed", places: ["p21", "p18", "p11"] },
        { id: "women", stage: "completed", places: ["p25", "p26", "p27"] },
      ],
      tables: [
        { number: 1, status: "free", match: null, next: [] },
        { number: 2, status: "free", match: null, next: [] },
        { number: 3, status: "free", match: null, next: [] },
        { number: 4, status: "free", match: null, next: [] },
        { number: 5, status: "free", match: null, next: [] },
        { number: 6, status: "out of service", match: null, next: [] },
      ],
      lastGroupMatches: [
        {
          id: "m17",
          a: "p10",
          b: "p12",
          sets: [
            [8, 11],
            [11, 6],
            [9, 11],
          ],
          winner: "p12",
        },
        {
          id: "m18",
          a: "p11",
          b: "p9",
          sets: [
            [11, 9],
            [7, 11],
            [11, 8],
          ],
          winner: "p11",
        },
        {
          id: "m23",
          a: "p14",
          b: "p16",
          sets: [
            [8, 11],
            [11, 7],
            [11, 9],
          ],
          winner: "p14",
        },
        {
          id: "m24",
          a: "p15",
          b: "p13",
          sets: [
            [11, 6],
            [11, 8],
          ],
          winner: "p15",
        },
        {
          id: "m34",
          a: "p21",
          b: "p22",
          sets: [
            [11, 8],
            [10, 12],
            [11, 6],
          ],
          winner: "p21",
        },
        {
          id: "m35",
          a: "p22",
          b: "p24",
          sets: [
            [11, 7],
            [9, 11],
            [11, 5],
          ],
          winner: "p22",
        },
      ],
      matches: [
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
          status: "finished",
          sets: [
            [11, 9],
            [8, 11],
            [11, 4],
          ],
          order: 2,
          winner: "p5",
        },
        {
          id: "m49",
          division: "kids",
          stage: "third",
          a: "p7",
          b: "p2",
          status: "finished",
          sets: [
            [11, 9],
            [5, 11],
            [8, 11],
          ],
          winner: "p2",
        },
        {
          id: "m50",
          division: "kids",
          stage: "final",
          a: "p1",
          b: "p5",
          status: "finished",
          sets: [
            [9, 11],
            [11, 8],
            [12, 14],
          ],
          winner: "p5",
        },
        {
          id: "m51",
          division: "men",
          stage: "quarterfinal",
          a: "p11",
          b: "p15",
          status: "finished",
          sets: [
            [11, 7],
            [11, 9],
          ],
          order: 1,
          winner: "p11",
        },
        {
          id: "m52",
          division: "men",
          stage: "quarterfinal",
          a: "p18",
          b: "p22",
          status: "finished",
          sets: [
            [8, 11],
            [11, 6],
            [11, 9],
          ],
          order: 2,
          winner: "p18",
        },
        {
          id: "m53",
          division: "men",
          stage: "quarterfinal",
          a: "p14",
          b: "p9",
          status: "finished",
          sets: [
            [11, 7],
            [8, 11],
            [11, 9],
          ],
          order: 3,
          winner: "p14",
        },
        {
          id: "m54",
          division: "men",
          stage: "quarterfinal",
          a: "p21",
          b: "p17",
          status: "finished",
          sets: [
            [11, 5],
            [11, 8],
          ],
          order: 4,
          winner: "p21",
        },
        {
          id: "m55",
          division: "men",
          stage: "semifinal",
          a: "p11",
          b: "p18",
          status: "finished",
          sets: [
            [9, 11],
            [8, 11],
          ],
          order: 1,
          from: ["winner of m51", "winner of m52"],
          winner: "p18",
        },
        {
          id: "m56",
          division: "men",
          stage: "semifinal",
          a: "p14",
          b: "p21",
          status: "finished",
          sets: [
            [11, 9],
            [7, 11],
            [10, 12],
          ],
          order: 2,
          from: ["winner of m53", "winner of m54"],
          winner: "p21",
        },
        {
          id: "m57",
          division: "men",
          stage: "third",
          a: "p11",
          b: "p14",
          status: "finished",
          sets: [
            [11, 8],
            [11, 6],
          ],
          from: ["loser of m55", "loser of m56"],
          winner: "p11",
        },
        {
          id: "m58",
          division: "men",
          stage: "final",
          a: "p18",
          b: "p21",
          status: "finished",
          sets: [
            [11, 9],
            [9, 11],
            [11, 13],
          ],
          from: ["winner of m55", "winner of m56"],
          winner: "p21",
        },
      ],
    },
  };
  var O = " ",
    Dt = "⁠",
    re = (e) => e.replace(/([ľť])(?=[ \u00a0])/g, "$1 "),
    y = {
      played: (e, t) => ["odohrané", `${e}${O}z${O}${t}`],
      present: "prítomní",
      playing: "hrajú",
      more: (e) => `${e ? e + ": " : ""}play-off ešte pribudne`,
      without: (e) => `Počty sú bez kategórie ${e}`,
      notBegun: "Zápasy sa ešte nezačali",
      nothing: "Práve sa nehrá",
      over: "Všetky zápasy sú odohrané",
      lost: "Bez spojenia, skúšame znova",
      asOf: (e) => `stav z${O}${e}`,
      retry: (e) => `o${O}${e}${O}s`,
      loading: "Načítavame turnaj",
      failed: "Turnaj sa nepodarilo načítať",
      again: (e) => `Skúšame znova o${O}${e}${O}s`,
      to: `K${O}stolu`,
      free: "voľný",
      out: "mimo prevádzky",
      next: "Nasleduje",
      noNext: re("Ďalší zápas tu zatiaľ nie je"),
      noMore: "Ďalší zápas tu už nie je",
      noneAny: (e) => re(`Na žiadnom stole ${e ? "už" : "zatiaľ"} nie je ďalší zápas`),
      noneYet: re("Na stoloch zatiaľ nie je žiadny zápas"),
      here: "Prítomní hráči:",
      noServe: "podanie neznáme",
      live: "hrá sa",
      sets: "sety",
      win: "výhra",
      walkover: "kontumácia",
      done: "odohrané",
      set: "set",
      match: "zápas",
      ref: "rozhodca:",
      noRef: "bez rozhodcu",
      timeout: "oddychový čas",
      used: "oddychový čas už využitý",
      serves: "podáva",
      table: "stôl",
      sec: (e) => `${e}${O}s`,
      card: { yellow: "žltá karta", red: "červená karta" },
      group: "skupina",
      Group: "Skupina",
      cols: ["výhry", "sety", "body"],
      outside: "mimo postupu",
      gone: "už nehrá",
      net: (e, t) => {
        let n = t > 1 && t < 5 ? "postupujú" : "postupuje";
        return `${e ? n[0].toUpperCase() + n.slice(1) : re("Zatiaľ ") + n}${O}${t}`;
      },
      groups: "skupiny",
      order: (e) => (e ? "konečné poradie" : "priebežné poradie"),
      playoff: "play-off",
      place: (e) => `${e}.${O}miesto`,
      tables: (e, t, n) => `Stoly ${e} až${O}${t}`,
      page: (e, t) => `${e}${O}z${O}${t}`,
      back: (e, t) => `${t ? "výsledky" : "stoly"} o${O}${e}${O}s`,
      stage: {
        round16: "osemfinále",
        quarterfinal: "štvrťfinále",
        semifinal: "semifinále",
        final: "finále",
        third: `zápas o${O}3.${O}miesto`,
      },
      short: {
        round16: "osemf.",
        quarterfinal: "štvrťf.",
        semifinal: "semif.",
        final: "finále",
        third: `o${O}3.${O}m.`,
      },
      from: {
        round16: ["víťaz osemfinále", ""],
        quarterfinal: ["víťaz štvrťfinále", ""],
        semifinal: ["víťaz semifinále", "porazený zo semifinále"],
      },
      div: (e) => e.replace("–", Dt + "–" + Dt),
    },
    ce = (e) => {
      e = Math.max(0, Math.floor(e));
      let t = Math.floor(e / 3600),
        n = Math.floor(e / 60) % 60,
        s = String(e % 60).padStart(2, "0");
      return t ? `${t}:${String(n).padStart(2, "0")}:${s}` : `${n}:${s}`;
    },
    W = {
      what: "Ukážka, údaje sú vymyslené",
      next: "Ďalšia časť",
      hold: "Zastaviť na tejto časti",
      lost: "Strata spojenia",
      fail: "Načítanie zlyhá",
      loading: "Načítava sa",
      before: "Pred prvým zápasom",
      playoffs: "Play-off mužov",
      finished: "Všetko odohrané",
      ten: "Desať stolov",
      again: "Začať znova",
      hide: "Skryť lištu",
      full: "Plná hala",
      three: "Tri vyhlásené",
      big: "Play-off so 16 hráčmi",
      live: "Štyri minúty od 13:42",
      end: "koniec ukážky",
      tests: "Skúšky:",
    };
  var de = 240,
    D = Nt,
    Ze = (e) => JSON.parse(JSON.stringify(e)),
    Lt = (e) => {
      let [t, n] = e.split(":").map(Number);
      return t * 3600 + n * 60;
    },
    wn = (e) =>
      [Math.floor(e / 3600), Math.floor(e / 60) % 60]
        .map((t, n) => (n ? String(t).padStart(2, "0") : String(t)))
        .join(":"),
    He = (e) => (e === "a" ? "b" : "a"),
    Ke = (e) => {
      let t = e[0] + e[1];
      return (t < 20 ? Math.floor(t / 2) : t) % 2;
    },
    qe = (e) => (e.status !== "playing" || !e.first || !e.now || kn(e.now) ? null : Ke(e.now) ? He(e.first) : e.first),
    kn = (e) => Math.max(...e) >= 11 && Math.abs(e[0] - e[1]) > 1,
    he = (e) => e.sets.reduce((t, [n, s]) => (n > s ? [t[0] + 1, t[1]] : [t[0], t[1] + 1]), [0, 0]);
  function Sn(e, t) {
    let n = t.filter((c) => c.winner),
      s = (c) => c[0] - c[1],
      o = (c, l) =>
        c.map((p) => {
          let r = { id: p, won: 0, sets: [0, 0], points: [0, 0] };
          for (let u of l) {
            let b = u.a === p ? 0 : u.b === p ? 1 : -1;
            if (b < 0) continue;
            u.winner === p && r.won++;
            let d = 1 - b,
              h = he(u);
            ((r.sets[0] += h[b]), (r.sets[1] += h[d]));
            for (let g of u.sets) ((r.points[0] += g[b]), (r.points[1] += g[d]));
          }
          return r;
        }),
      i = o(e, n);
    return [...new Set(i.map((c) => c.won))]
      .sort((c, l) => l - c)
      .flatMap((c) => {
        let l = i.filter((u) => u.won === c);
        if (l.length < 2) return l;
        let p = l.map((u) => u.id),
          r = o(
            p,
            n.filter((u) => p.includes(u.a) && p.includes(u.b)),
          );
        return (
          r.sort(
            (u, b) =>
              b.won - u.won || s(b.sets) - s(u.sets) || s(b.points) - s(u.points) || p.indexOf(u.id) - p.indexOf(b.id),
          ),
          r.map((u) => i.find((b) => b.id === u.id))
        );
      });
  }
  function je(e, t) {
    let n = e === "ten" ? "live" : e,
      s = ["before", "playoffs", "finished"].includes(n) ? D[n] : n === "big" ? D.playoffs : D,
      o = s.now ?? D.tournament.now,
      i = Ze(
        s === D ? D.matches : n === "before" ? [] : [...D.matches.filter((m) => m.stage === "group"), ...s.matches],
      ),
      c = new Map((s.lastGroupMatches ?? []).map((m) => [m.id, m]));
    for (let m of i) {
      let _ = c.get(m.id);
      _ && Object.assign(m, { sets: _.sets, winner: _.winner, status: "finished", now: void 0, timeout: void 0 });
    }
    let l = Ze(s.tables),
      p = (m) => i.find((_) => _.id === m),
      r = { present: 0, played: 0, total: 0, ...s.progress },
      u = r.played;
    for (let m of i) m.server && m.now && (m.first = Ke(m.now) ? He(m.server) : m.server);
    let b = new Map(),
      d = new Map();
    if (s === D && (e === "live" || e === "ten"))
      for (let m of D.events) {
        if (m.at > t || !m.match) continue;
        let _ = p(m.match),
          w = l.find((k) => k.number === (m.table ?? _.table));
        if (
          (m.type === "point" && (_.now = m.now),
          m.type === "timeout over" && delete _.timeout,
          m.type === "set" &&
            ((_.sets = m.sets),
            (_.now = [0, 0]),
            _.first && (_.first = He(_.first)),
            d.set(_.id, m.at),
            (_.setSeconds = 0)),
          m.type === "finished")
        ) {
          ((_.sets = m.sets), (_.winner = m.winner), (_.status = "finished"), delete _.now, delete _.timeout, u++);
          for (let k of i)
            k.from?.forEach((A, T) => {
              let [f, , P] = A.split(" ");
              P === _.id && (k[T ? "b" : "a"] = f === "winner" ? _.winner : _.a === _.winner ? _.b : _.a);
            });
        }
        (m.type === "called" &&
          ((_.status = "called"),
          (w.status = "free"),
          (w.match = null),
          (w.next = [_.id, ...w.next.filter((k) => k !== _.id)])),
          m.type === "started" &&
            (Object.assign(_, { status: "playing", now: m.now, referee: m.referee, setSeconds: 0, matchSeconds: 0 }),
            (w.status = "playing"),
            (w.match = _.id),
            (w.next = w.next.filter((k) => k !== _.id)),
            b.set(_.id, m.at),
            d.set(_.id, m.at)));
      }
    for (let m of i)
      m.status === "playing" &&
        ((m.setSeconds += t - (d.get(m.id) ?? 0)),
        (m.matchSeconds += t - (b.get(m.id) ?? 0)),
        m.timeout && ((m.timeout.secondsLeft -= Math.floor(t)), m.timeout.secondsLeft <= 0 && delete m.timeout));
    let h = Ze(s.divisions ?? D.divisions).map((m) => ({ ...D.divisions.find((_) => _.id === m.id), ...m })),
      g = Object.fromEntries(Object.entries(D.players).map(([m, _]) => [m, _.name])),
      x = (m) => (m ? (g[m] ?? m) : "");
    for (let m of Xe) g[m] = m;
    let v = (m) => y.div(D.divisions.find((_) => _.id === m)?.name ?? m),
      M = (m) => (m.stage === "group" ? `${y.group} ${m.group.split("-").pop()}` : y.stage[m.stage]),
      S = (m) => ({
        a: x(m.a),
        b: x(m.b),
        div: v(m.division),
        where: M(m),
        short: m.stage === "group" ? `sk. ${m.group.split("-").pop()}` : y.short[m.stage],
      }),
      q = (m) => {
        let _ = m.next,
          w = m.status === "free" && _[0] && p(_[0])?.status === "called" ? p(_[0]) : null,
          k = m.match ? p(m.match) : (w ?? void 0),
          A =
            m.status === "out of service"
              ? "out"
              : m.status === "playing"
                ? k.winner
                  ? "done"
                  : "play"
                : w
                  ? "called"
                  : "free",
          T = k && S(k);
        return {
          n: m.number,
          kind: A,
          m: k,
          a: T?.a ?? "",
          b: T?.b ?? "",
          div: T?.div ?? "",
          where: T?.where ?? "",
          queue: A === "out" ? [] : (w ? _.slice(1) : _).slice(0, 3).map((f) => S(p(f))),
        };
      },
      j = l.map(q);
    e === "ten" &&
      j.push(
        ...D.moreTables.tables.map((m) => {
          let _ = y.div(D.moreTables.division),
            w = (f) => ({ a: f.a, b: f.b, div: _, where: `${y.group} ${f.group}`, short: `sk. ${f.group}` }),
            k = m.match ?? (m.called ? m.next[0] : null),
            A = k && w(k),
            T = k && {
              id: "t" + m.number,
              division: _,
              stage: "group",
              group: k.group,
              ...k,
              sets: k.sets ?? [],
              status: m.match ? "playing" : "called",
            };
          return (
            T?.server &&
              T.now &&
              ((T.first = Ke(T.now) ? He(T.server) : T.server), (T.setSeconds += t), (T.matchSeconds += t)),
            {
              n: m.number,
              kind: m.status === "playing" ? "play" : m.called ? "called" : "free",
              m: T,
              a: A?.a ?? "",
              b: A?.b ?? "",
              div: A ? _ : "",
              where: A?.where ?? "",
              queue: (m.called ? m.next.slice(1) : m.next).map(w),
            }
          );
        }),
      );
    let $ = e === "full" || e === "three" || e === "big";
    if (
      ((e === "full" || e === "three") &&
        ((j = xn(e === "three", t)),
        (i.length = 0),
        (u = 12),
        Object.assign(r, { present: 24, total: 36, playoffStillToCome: !1 })),
      e === "big")
    ) {
      let m = Mn();
      (i.splice(0, i.length, ...m),
        (j = j.map((_) => ({ ..._, kind: _.kind === "out" ? "out" : "free", m: void 0, queue: [] }))));
      for (let _ of m) {
        if (_.table) {
          let w = S(_);
          Object.assign(j[_.table - 1], {
            kind: _.status === "called" ? "called" : "play",
            m: _,
            ...w,
            div: y.div(Je),
          });
        }
        _.status === "playing" && ((_.setSeconds += t), (_.matchSeconds += t));
      }
      ((u = m.filter((_) => _.winner).length), (r.present = 16), (r.total = 16));
    }
    $ && h.splice(0, h.length, ...(e === "big" ? [{ id: "test", name: Je, stage: "playoff" }] : []));
    let E =
        n === "before" || $
          ? []
          : D.groups.map((m) => {
              let _ = i.filter((k) => k.group === m.id),
                w = m.through;
              return {
                id: m.id,
                name: m.name,
                through: m.through,
                final: _.every((k) => k.winner),
                rows: Sn(
                  m.standings.map((k) => k.player),
                  _,
                ).map((k, A) => {
                  let T = D.players[k.id];
                  return {
                    ...k,
                    place: A + 1,
                    name: T.name,
                    outside: !!T.outside,
                    gone: !!T.withdrawn,
                    through: !T.outside && w-- > 0,
                  };
                }),
              };
            }),
      B = e === "ten" ? y.div(D.moreTables.division) : void 0;
    return {
      name: D.tournament.name,
      venue: D.tournament.venue,
      clock: wn(Lt(o) + t),
      at: Lt(o) + t,
      players: g,
      tables: j,
      matches: i,
      divisions: h,
      groups: E,
      groupsOf: Object.fromEntries(h.map((m) => [m.id, D.groups.filter((_) => _.division === m.id).map((_) => _.id)])),
      progress: {
        present: r.present,
        played: u,
        total: r.total,
        playing: j.filter((m) => m.kind === "play" && m.div !== B).length * 2,
        more: !!r.playoffStillToCome,
        without: B,
      },
    };
  }
  function Be(e, t, n = 7) {
    let s = D.timing,
      o = [],
      i = e.tables.length;
    if (i > 6) {
      let p = Math.ceil(i / 2),
        r = e.tables.map((u) => u.n);
      for (let u = 0; u < s.tables / s.whenTablesNeedTwoTurns; u++)
        o.push({
          kind: "tables",
          div: "",
          secs: s.whenTablesNeedTwoTurns,
          page: (u % 2) + 1,
          pages: 2,
          tables: u % 2 ? r.slice(p) : r.slice(0, p),
        });
    } else o.push({ kind: "tables", div: "", secs: s.tables, page: 1, pages: 1, tables: e.tables.map((p) => p.n) });
    let c = (p) => e.matches.some((r) => r.division === p && r.stage !== "group");
    for (let p of e.divisions)
      if (!c(p.id) && e.groupsOf[p.id].length && e.groups.length) {
        let r = e.groups.filter((h) => e.groupsOf[p.id].includes(h.id)),
          u = [],
          b = Math.max(...r.map((h) => h.rows.length)),
          d = b * 2 <= n + 1 ? 4 : 2;
        for (let h = 0; h < r.length; h += d) u.push(r.slice(h, h + d).map((g) => g.id));
        u.forEach((h, g) =>
          o.push({ kind: "groups", div: p.id, secs: s.standings, page: g + 1, pages: u.length, groups: h }),
        );
      }
    let l = e.divisions.filter((p) => c(p.id));
    return (l.length && o.push({ kind: "bracket", div: l[t % l.length].id, secs: s.bracket, page: 1, pages: 1 }), o);
  }
  var Xe = [
      "Patrik Zelenay-Majerský",
      "Rastislav Gajdošík",
      "Maximilián Bartovič",
      "Ján Záhradník-Podhorský",
      "Bohuslav Hrivňák",
      "Ctibor Ďurkovič",
      "Ľubomír Švec",
      "Vojtech Hrabovec",
      "Kristián Mrázik",
      "Štefan Kučera",
      "Svetozár Benčík",
      "Tibor Nemec",
      "Emil Šebo",
      "Ľudovít Ťapák",
      "Gejza Žáčik",
      "Jaroslav Šťavina",
      "Dalibor Kráľ",
      "Peter Hronský-Zelený",
      "Otakar Ďuriš",
      "Miloslav Čerňan",
      "Alojz Jančovič",
      "Radovan Šoltés",
      "Zdenko Ľahký",
      "Viliam Ondrášik",
    ],
    Je = "Muži 36–65";
  function xn(e, t) {
    let n = y.div(Je);
    return [0, 1, 2, 3, 4, 5].map((s) => {
      let o = "ABCDEF"[s],
        i = Xe.slice(s * 4, s * 4 + 4),
        c = `${y.group} ${o}`,
        l = e && s % 2 === 0,
        p = {
          id: "h" + s,
          division: n,
          stage: "group",
          group: o,
          a: i[0],
          b: i[1],
          status: l ? "called" : "playing",
          sets: l
            ? []
            : s === 3
              ? [
                  [11, 9],
                  [8, 11],
                  [11, 13],
                  [11, 4],
                  [9, 11],
                ]
              : [
                  [11, 9],
                  [9, 11],
                ],
          now: [
            [12, 11],
            [10, 10],
            [9, 10],
            [10, 8],
            [14, 15],
            [0, 0],
          ][s],
          first: s % 2 ? "a" : "b",
          timeoutUsed: s % 3 ? ["a", "b"] : ["a"],
          cards:
            s % 2
              ? [
                  { player: "a", colour: "yellow" },
                  { player: "b", colour: "red" },
                ]
              : [],
          timeout: s === 1 ? { by: "a", secondsLeft: 52 - Math.floor(t) } : void 0,
          referee: s === 4 ? void 0 : "Rastislav",
          setSeconds: 754 + t,
          matchSeconds: 3754 + t,
        };
      return (
        p.timeout && p.timeout.secondsLeft <= 0 && delete p.timeout,
        {
          n: s + 1,
          kind: l ? "called" : "play",
          m: p,
          a: i[0],
          b: i[1],
          div: n,
          where: c,
          queue: [
            [2, 3],
            [0, 2],
            [1, 3],
          ].map(([r, u]) => ({ a: i[r], b: i[u], div: n, where: c, short: `sk. ${o}` })),
        }
      );
    });
  }
  function Mn() {
    let e = Xe.slice(0, 16),
      t = [],
      n = (s, o, i, c, l, p = {}) =>
        t.push({
          id: s,
          division: "test",
          stage: o,
          order: i,
          a: c,
          b: l,
          status: p.winner ? "finished" : "waiting",
          sets: p.winner
            ? p.winner === c
              ? [
                  [11, 7],
                  [9, 11],
                  [11, 8],
                ]
              : [
                  [7, 11],
                  [9, 11],
                ]
            : [],
          ...p,
        });
    for (let s = 0; s < 8; s++)
      n(
        "r" + s,
        "round16",
        s + 1,
        e[s * 2],
        e[s * 2 + 1],
        s < 5
          ? { winner: e[s * 2 + (s % 2)] }
          : s === 5
            ? {
                status: "playing",
                table: 3,
                sets: [[11, 7]],
                now: [10, 9],
                first: "a",
                referee: "Oskar",
                setSeconds: 205,
                matchSeconds: 498,
              }
            : s === 6
              ? { status: "called", table: 4 }
              : {},
      );
    return (
      n("q0", "quarterfinal", 1, e[0], e[3], {
        status: "playing",
        table: 1,
        sets: [],
        now: [2, 4],
        first: "b",
        setSeconds: 65,
        matchSeconds: 65,
      }),
      n("q1", "quarterfinal", 2, e[4], e[7], { status: "called", table: 2 }),
      n("q2", "quarterfinal", 3, e[8], null),
      n("q3", "quarterfinal", 4, null, null),
      n("s0", "semifinal", 1, null, null),
      n("s1", "semifinal", 2, null, null),
      n("t", "third", 1, null, null),
      n("f", "final", 1, null, null),
      t
    );
  }
  var Tn = 0,
    is = Array.isArray;
  function a(e, t, n, s, o, i) {
    t || (t = {});
    var c,
      l,
      p = t;
    if ("ref" in p) for (l in ((p = {}), t)) l == "ref" ? (c = t[l]) : (p[l] = t[l]);
    var r = {
      type: e,
      props: p,
      key: n,
      ref: c,
      __k: null,
      __: null,
      __b: 0,
      __e: null,
      __c: null,
      constructor: void 0,
      __v: --Tn,
      __i: -1,
      __u: 0,
      __source: o,
      __self: i,
    };
    if (typeof e == "function" && (c = e.defaultProps)) for (l in c) p[l] === void 0 && (p[l] = c[l]);
    return (H.vnode && H.vnode(r), r);
  }
  var $n = {
    pred: "before",
    playoff: "playoffs",
    koniec: "finished",
    desat: "ten",
    plna: "full",
    tri: "three",
    pavuk16: "big",
  };
  function Ot() {
    let e = new URLSearchParams(location.search),
      t = (e.get("demo") ?? "").split(","),
      n = performance.now(),
      s = Math.min(de, Math.max(0, Number(e.get("t")) || 0)),
      o = t.map((p) => $n[p]).find(Boolean) ?? "live",
      i = Math.max(0, Number(e.get("cast")) || 0),
      c = 0,
      l = s;
    if (i) {
      let p = je(o, s);
      ((l = [0, 1, 2, 3]
        .flatMap((u) => Be(p, u))
        .slice(0, i - 1)
        .reduce((u, b) => u + b.secs, 0)),
        (c = l - s));
    }
    return {
      scene: o,
      t0: s,
      since: n,
      shift: c,
      hold: t.includes("stoj") ? l : null,
      lost: t.includes("spojenie"),
      lostAt: s,
      lostSince: n,
      fail: t.includes("chyba"),
      failSince: n,
      loading: t.includes("nacitanie"),
      strip: e.get("strip") !== "0",
    };
  }
  var Rt = (e, t) => ({
    ...e,
    scene: t,
    t0: 0,
    since: performance.now(),
    shift: 0,
    hold: null,
    lost: !1,
    fail: !1,
    loading: !1,
  });
  function Ut({ d: e, set: t, t: n, now: s, rot: o, next: i, end: c }) {
    let l = (r, u) =>
        a("button", {
          type: "button",
          id: "d-" + r,
          "aria-pressed": e.scene === r,
          onClick: () => t(Rt(e, e.scene === r && r !== "live" ? "live" : r)),
          children: u,
        }),
      p = R(null);
    return (
      Z(() => {
        let r = document.documentElement.style,
          u = new ResizeObserver(() => r.setProperty("--strip", p.current.offsetHeight + "px"));
        return (
          u.observe(p.current),
          () => {
            (u.disconnect(), r.removeProperty("--strip"));
          }
        );
      }, []),
      a("aside", {
        ref: p,
        class: "demo",
        "aria-label": W.what,
        children: [
          a("b", { children: W.what }),
          a("span", { class: "tm", children: [ce(n), " / ", ce(de), c && ", " + W.end] }),
          a("button", { type: "button", id: "d-again", onClick: () => t(Rt(e, e.scene)), children: W.again }),
          a("button", { type: "button", id: "d-next", onClick: i, children: W.next }),
          a("button", {
            type: "button",
            id: "d-hold",
            "aria-pressed": e.hold !== null,
            onClick: () => t({ ...e, hold: e.hold !== null ? null : o, shift: e.hold !== null ? o - n : e.shift }),
            children: W.hold,
          }),
          a("button", {
            type: "button",
            id: "d-lost",
            "aria-pressed": e.lost,
            onClick: () => t({ ...e, lost: !e.lost, lostAt: n, lostSince: s }),
            children: W.lost,
          }),
          a("button", {
            type: "button",
            id: "d-fail",
            "aria-pressed": e.fail,
            onClick: () => t({ ...e, fail: !e.fail, failSince: s, loading: !1 }),
            children: W.fail,
          }),
          l("before", W.before),
          l("playoffs", W.playoffs),
          l("finished", W.finished),
          l("ten", W.ten),
          a("span", { children: W.tests }),
          l("full", W.full),
          l("three", W.three),
          l("big", W.big),
          a("button", {
            type: "button",
            id: "d-loading",
            "aria-pressed": e.loading,
            onClick: () => t({ ...e, loading: !e.loading, fail: !1 }),
            children: W.loading,
          }),
          a("button", { type: "button", id: "d-hide", onClick: () => t({ ...e, strip: !1 }), children: W.hide }),
        ],
      })
    );
  }
  var Ye = new Map(),
    ee = null;
  function K(e, t = 700, n = 76) {
    let s = t + "|" + n + "|" + e,
      o = Ye.get(s);
    if (o !== void 0) return o;
    (ee ||
      ((ee = document.createElement("span")),
      ee.setAttribute("aria-hidden", "true"),
      (ee.style.cssText =
        "position:fixed;left:0;top:0;visibility:hidden;white-space:pre;font:100px/1 Archivo;font-variant-numeric:tabular-nums"),
      document.body.append(ee)),
      (ee.style.fontWeight = String(t)),
      (ee.style.fontStretch = n + "%"),
      (ee.textContent = e));
    let i = ee.getBoundingClientRect().width / 100;
    return (Ye.set(s, i), i);
  }
  var Wt = () => Ye.clear();
  function J(e, t, n, s = {}) {
    let { max: o = 99, weight: i = 700, lh: c = 0.98, first: l = 0 } = s,
      [p, ...r] = e.split(" "),
      u = r.join(" "),
      b = [];
    ((!r.length || !s.two) && b.push([e]),
      r.length && !s.one && (b.push([p, u]), u.includes("-") && b.push([p, ...u.split(/(?<=-)/)])));
    let d = { size: 0, stretch: 76, lines: [e] };
    for (let h of b)
      for (let g of [80, 72, 64]) {
        let x = Math.min(o, n / (h.length * c + 0.1), ...h.map((v, M) => (t - (M ? 0 : l)) / K(v, i, g)));
        x > d.size * 1.03 && (d = { size: x, stretch: g, lines: h });
      }
    return d;
  }
  var V = (e, t, n, s = 650) => [84, 78, 72, 66, 62].find((o) => K(e, s, o) * n <= t) ?? 62;
  var le = () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    te = "cubic-bezier(.5,0,.12,1)",
    zn = "cubic-bezier(.22,.8,.24,1)";
  function ge({ v: e, cls: t = "", size: n }) {
    let s = R(null),
      o = R(e);
    return (
      Z(() => {
        o.current !== e &&
          ((o.current = e),
          le() ||
            s.current?.animate(
              [{ transform: "scale(1.5)" }, { transform: "scale(.94)", offset: 0.6 }, { transform: "none" }],
              { duration: 380, easing: zn },
            ));
      }, [e]),
      a("b", { ref: s, class: "num " + t, style: n ? { fontSize: n + "rem" } : void 0, children: e })
    );
  }
  var Pn = () => a("i", { class: "T", role: "img", "aria-label": y.used, children: "T" });
  function et({ m: e, s: t }) {
    return a(U, {
      children: [
        e.timeoutUsed?.includes(t) && e.timeout?.by !== t && a(Pn, {}),
        e.cards
          ?.filter((n) => n.player === t)
          .map((n, s) => a("i", { class: "card " + n.colour, role: "img", "aria-label": y.card[n.colour] }, s)),
      ],
    });
  }
  var An = (e, t) =>
      e
        ? ((e.timeoutUsed?.includes(t) && e.timeout?.by !== t ? 1 : 0) +
            (e.cards?.filter((n) => n.player === t).length ?? 0)) *
          4.2
        : 0,
    Cn = 11.6,
    Ft = 1.3,
    be = 12,
    Vt = 13.6,
    En = (e) => (e.kind === "out" ? 0 : e.queue.length ? e.queue.length + 1 : 1),
    Hn = (e) => (e.every((t) => t.queue.length < 2) ? 126 : 110.4),
    Gt = (e) =>
      e.kind === "out"
        ? 6.6
        : e.kind === "free"
          ? Math.max(6.6, En(e) * 3.5)
          : (e.kind === "called" ? 14.2 : 13.2) + (e.m?.timeout ? 5.6 : 0);
  function qn(e, t, n = !1) {
    let s = (l) =>
        l.kind === "called"
          ? 31
          : l.kind === "play" || l.kind === "done"
            ? 22 + (l.m?.timeout ? 5.6 : 0)
            : l.kind === "free"
              ? Math.max(n ? 0 : 10, Gt(l))
              : n
                ? 6.6
                : 8,
      o = e.map(Gt),
      i = t - Ft * (e.length - 1) - o.reduce((l, p) => l + p, 0);
    if (i < 0) {
      let l = 1 + i / o.reduce((p, r) => p + r, 0);
      ((o = o.map((p) => p * l)), (i = 0));
    }
    for (let [l, p] of [
      [["called"], 22.8],
      [["play", "done"], 17],
      [["called"], 31],
      [["play", "done"], 99],
      [["free", "out"], 99],
    ]) {
      let r = (u) => Math.min(s(u), p + (u.m?.timeout ? 5.6 : 0));
      for (let u = 0; u < 8 && i > 0.01; u++) {
        let b = e.map((h, g) => (l.includes(h.kind) && o[g] < r(h) - 0.01 ? g : -1)).filter((h) => h >= 0);
        if (!b.length) break;
        let d = i / b.length;
        for (let h of b) {
          let g = Math.min(d, r(e[h]) - o[h]);
          ((o[h] += g), (i -= g));
        }
      }
    }
    let c = Cn;
    return o.map((l) => {
      let p = { y: c, h: l };
      return ((c += l + Ft), p);
    });
  }
  var jn = (e) => Object.fromEntries(Object.entries(e).map(([t, n]) => [t, +n.toFixed(3) + "rem"]));
  function Bn({ t: e, h: t, over: n, w: s, room: o }) {
    if (e.kind === "out") return null;
    let i = e.queue,
      c = i.every((v) => v.where === i[0].where && v.div === i[0].div),
      l = s > 120 && i.length === 1,
      p = i.length ? (c ? `${y.next}: ${i[0].where}` : `${y.next}:`) : n ? y.noMore : y.noNext,
      r = (v) => re(`${c ? "" : v.short + "  "}${v.a} – ${v.b}`),
      u = l ? [re(i[0].a + " –"), i[0].b] : i.map(r),
      b = u.length + 1,
      d = Math.max(K(p, 600, 62), ...u.map((v) => K(v, 800, 62))),
      h = Math.min(i.length ? (l ? 4.4 : 4) : 3.5, (t / Math.max(b, 1.85)) * 0.975, o / d),
      g = Math.min(1.16, Math.max(1.02, t / b / h)),
      x = Math.min(V(p, o, h, 600), ...u.map((v) => V(v, o, h, 800)));
    return a("div", {
      class: "q",
      style: { left: Vt + s + 2.4 + "rem", width: o + "rem", fontSize: h + "rem", lineHeight: g, fontStretch: x + "%" },
      children: [a("p", { children: p }), u.map((v, M) => a("p", { children: a("b", { children: v }) }, M))],
    });
  }
  function Nn({ t: e, m: t, fs: n, w: s }) {
    let o = t.sets.map((b) => b.join(":")).join("  "),
      i = t.referee ? `${y.ref} ${t.referee}` : y.noRef,
      c =
        t.status === "playing"
          ? `${t.first ? "" : y.noServe + "   "}${y.set} ${ce(t.setSeconds)}   ${y.match} ${ce(t.matchSeconds)}   ${i}`
          : t.winner
            ? y.done
            : "",
      l = [`${e.div}, ${e.where}`, e.where],
      p = s - 3,
      r = l.find((b) => K(`${b}   ${o}${c}`, 650, 62) * n <= p) ?? e.where,
      u = V(`${r}   ${o}${c}`, p, n);
    return a("p", {
      class: "info",
      style: { fontSize: n + "rem", fontStretch: u + "%" },
      children: [a("span", { children: [r, o && a("b", { children: "   " + o })] }), a("span", { children: c })],
    });
  }
  function It(e, t, n) {
    let s = e.m,
      o = e.kind === "called",
      i = o || e.kind === "play" || e.kind === "done",
      c = s?.timeout ? 5.6 : 0,
      l = Math.min(4, Math.max(3.3, (t.h - c) * 0.2)),
      p = i ? t.h - l * 1.14 - c : t.h,
      r = p - 1.2,
      u = Math.min(15, r * 1.16),
      b = o ? 31 : be,
      d = (g) => (o ? n / 2 - 4.6 - (g === "a" ? b - be - 1.6 : 0) : n / 2 - 13.4 - u * 1.2 - 2.2);
    return {
      on: i,
      fs: l,
      H: p,
      inner: r,
      pts: u,
      sheet: b,
      set: (g, x) =>
        ["a", "b"].map((v) =>
          J(e[v], d(v), r - 0.5, { ...g, max: x, weight: o ? 800 : 700, first: o ? 0 : An(s, v) + 0.9 }),
        ),
    };
  }
  var Qe = (e) => Math.min(...e.map((t) => t.size));
  function Dn(e, t, n) {
    let s = n > 120,
      o = e.flatMap((c, l) =>
        c.kind !== "play" && c.kind !== "done" ? [] : [Qe(It(c, t[l], n).set(s ? { one: !0 } : { two: !0 }, 7))],
      ),
      i = Math.max(0, ...o) * (s ? 0.78 : 0.93);
    return { cap: Math.min(99, ...o.filter((c) => c >= i)), from: s ? i : 99 };
  }
  function Ln({ t: e, b: t, live: n, over: s, w: o, cap: i, from: c }) {
    let l = R(null),
      p = e.m,
      r = R(e),
      u = e.kind,
      { on: b, fs: d, H: h, inner: g, pts: x, sheet: v, set: M } = It(e, t, o),
      S = p ? he(p) : [0, 0],
      q = u === "called" && t.h > 21,
      j = b ? M({ two: !0 }, u === "called" ? 12.5 : i) : [],
      $ = b && u !== "called" ? M({ one: !0 }, i) : [],
      E = $.length && Qe($) >= Math.min(c, 90) * 0.96 ? $ : j,
      B = Qe(E),
      m = p && n ? qe(p) : null;
    Z(() => {
      let w = r.current,
        k = l.current;
      if (((r.current = e), le())) return;
      let A = (T, f, P, z = 0, C = te) =>
        k.querySelector(T)?.animate(f, { duration: P, delay: z, easing: C, fill: "backwards" });
      if (u === "called" && w.kind !== "called") {
        for (let T of [".a", ".b"]) A(T, [{ background: "#dfe7e1" }, { background: "#dfe7e1" }], 1650);
        (A(".a .fill", [{ transform: "translateX(100%)" }, { transform: "none" }], 800, 850),
          A(".b .fill", [{ transform: "translateX(-100%)" }, { transform: "none" }], 800, 850),
          A(
            ".sheet",
            [
              { width: be + "rem", fontSize: "12rem" },
              { width: be + "rem", fontSize: "12rem" },
            ],
            420,
          ),
          A(".sheet small", [{ fontSize: "0" }, { fontSize: "0" }], 420),
          k
            .querySelector(".sheet")
            .animate(
              [
                { transform: "scale(1.12) rotate(-2deg)" },
                { transform: "scale(.98) rotate(.4deg)", offset: 0.72 },
                { transform: "none" },
              ],
              { duration: 620, delay: 420, easing: te },
            ));
      }
      if (u === "play" && w.kind === "called") {
        A(".a .nm", [{ transform: "translateX(17.4rem)" }, { transform: "none" }], 800);
        for (let T of [".a .nm", ".b .nm", ".info"]) {
          let f = k.querySelector(T).style.fontSize;
          A(T, [{ fontSize: f }, { fontSize: f }], 800);
        }
        for (let T of [".a .pts", ".b .pts", ".sets", ".info"])
          A(T, [{ visibility: "hidden" }, { visibility: "hidden" }], 460);
        A(".sheet", [{ width: "31rem" }, { width: be + "rem" }], 800);
      }
      if (u === "done" && w.kind === "play") {
        let T = p.winner === p.a ? ".b" : ".a";
        A(
          T + " .gone",
          [
            { clipPath: "inset(0)", visibility: "visible" },
            { clipPath: T === ".b" ? "inset(0 0 0 100%)" : "inset(0 100% 0 0)", visibility: "visible" },
          ],
          800,
        );
      }
      if (u === "play" && w.m?.now && p.now && w.m.id === p.id)
        for (let T of [0, 1])
          p.now[T] > w.m.now[T] && A(T ? ".b .hit" : ".a .hit", [{ opacity: 0.24 }, { opacity: 0 }], 900, 0, "ease-in");
    }, [e]);
    let _ = (w, k) => {
      let A = E[k],
        T = u === "done" && p.winner !== p[w],
        f = (P) =>
          a("p", {
            class: "nm",
            "aria-hidden": P || void 0,
            style: { fontSize: B + "rem", fontStretch: A.stretch + "%" },
            children: A.lines.map((z, C) =>
              a(
                "span",
                {
                  children: [
                    z,
                    C === 0 && u !== "called" && p && a("i", { class: "marks", children: a(et, { m: p, s: w }) }),
                    C < A.lines.length - 1 && !z.endsWith("-") ? " " : "",
                  ],
                },
                C,
              ),
            ),
          });
      return a("div", {
        class: `half ${w}${T ? " lost" : ""}`,
        children: [
          a("i", { class: "fill" }),
          a("i", { class: "hit" }),
          f(!1),
          T && a("div", { class: "gone half " + w, "aria-hidden": "true", children: f(!0) }),
          u === "play" && a(ge, { v: p.now[k], cls: "pts", size: x }),
          u === "done" && !T && a("b", { class: "won", children: y.win }),
        ],
      });
    };
    return a("li", {
      ref: l,
      "data-n": e.n,
      class: `lane ${u}${q ? " big" : ""}`,
      style: { ...jn({ top: t.y, height: t.h }), "--w": o + "rem" },
      children: [
        a("b", {
          class: "sheet",
          style: {
            width: v + "rem",
            height: (u === "play" || u === "done" ? h + 0.6 : t.h) + "rem",
            fontSize:
              (u === "called"
                ? t.h * (q ? 0.68 : 0.8)
                : u === "play" || u === "done"
                  ? Math.min(12, (h + 0.6) * 1.06)
                  : t.h * 0.8) + "rem",
          },
          children: [
            u === "called"
              ? a("small", { style: { fontSize: (q ? 8.6 : 6) + "rem" }, children: y.to })
              : a("span", { class: "sr", children: [y.table, " "] }),
            a("span", { class: "n", children: e.n }),
          ],
        }),
        a("div", {
          class: "surf",
          style: { height: h + "rem" },
          children: [
            b &&
              a(U, {
                children: [
                  _("a", 0),
                  _("b", 1),
                  a("i", { class: "net" }),
                  u !== "called" &&
                    p &&
                    a("b", {
                      class: "sets num",
                      children:
                        u === "done" && p.status === "walkover"
                          ? y.walkover
                          : a(U, {
                              children: [
                                a("small", { children: y.sets }),
                                a("span", {
                                  style: { fontSize: Math.min(8, g * 0.56, (g - 3.9) / 0.84) + "rem" },
                                  children: [a(ge, { v: S[0] }), ":", a(ge, { v: S[1] })],
                                }),
                              ],
                            }),
                    }),
                  m && a("i", { class: "ball " + m, role: "img", "aria-label": `${y.serves} ${e[m]}` }),
                ],
              }),
            u === "free" && a("b", { class: "word", children: y.free }),
            u === "out" &&
              a(U, {
                children: [
                  a("i", { class: "leaf" }),
                  a("i", { class: "leaf" }),
                  a("b", { class: "word", children: y.out }),
                ],
              }),
          ],
        }),
        b && p && a(Nn, { t: e, m: p, fs: d, w: o }),
        p?.timeout && a(Rn, { who: e[p.timeout.by], by: p.timeout.by, left: p.timeout.secondsLeft, w: o }),
        a(Bn, { t: e, h: t.h - (p?.timeout ? 5.6 : 0), over: s, w: o, room: 184 - Vt - o - 2.4 }),
      ],
    });
  }
  function Rn({ who: e, by: t, left: n, w: s }) {
    let o = `${y.timeout}: ${e}`,
      i = s - 20,
      c = V(o, i, 4.2, 800);
    return a("div", {
      class: "time " + t,
      role: "timer",
      children: a("b", {
        style: { fontStretch: c + "%" },
        children: [
          a("i", { class: "T", children: "T" }),
          o,
          a("span", { class: "num", children: y.sec(n) }),
          a("i", { class: "drain", children: a("i", { style: { transform: `scaleX(${n / 60})` } }) }),
        ],
      }),
    });
  }
  function Zt({ s: e, nums: t, live: n, room: s, head: o }) {
    let i = e.tables.filter((d) => t.includes(d.n)),
      c = i.every((d) => d.kind === "free" || d.kind === "out"),
      l = c && e.progress.total > 0 && e.progress.played >= e.progress.total && !e.progress.more;
    if (c && i.every((d) => !d.queue.length))
      return a("section", {
        class: "part tables rest",
        "aria-label": "Stoly",
        children: [o, a(On, { s: e, ts: i, end: l })],
      });
    let p = qn(i, s, l),
      r = Hn(i),
      u = Dn(i, p, r),
      b = p[p.length - 1];
    return a("section", {
      class: "part tables",
      "aria-label": "Stoly",
      children: [
        o,
        a("ul", { children: i.map((d, h) => a(Ln, { t: d, b: p[h], live: n, over: l, w: r, ...u }, d.n)) }),
        c &&
          a("div", {
            class: "calm",
            style: { top: b.y + b.h + 2 + "rem", bottom: "3rem" },
            children: a("h1", { children: e.progress.total ? y.nothing : y.notBegun }),
          }),
      ],
    });
  }
  function On({ s: e, ts: t, end: n }) {
    return a(U, {
      children: [
        a("div", {
          class: "calm",
          children: [
            a("h1", { class: n ? "end" : "", children: n ? y.over : e.progress.total ? y.nothing : y.notBegun }),
            n &&
              a("div", {
                class: "podiums",
                children: e.divisions
                  .filter((s) => s.places)
                  .map((s) =>
                    a(
                      "div",
                      {
                        children: [
                          a("h2", { children: y.div(s.name) }),
                          a("ol", {
                            children: s.places.map((o, i) => {
                              let c = [19, 12, 12][i],
                                l = J(e.players[o], 46, c, { max: i ? 7 : 9, one: !!i, two: !i, weight: 800 });
                              return a(
                                "li",
                                {
                                  class: i ? "" : "first",
                                  style: { height: c + "rem" },
                                  children: [
                                    a("b", { class: "num", children: [i + 1, "."] }),
                                    a("span", {
                                      style: { fontSize: l.size + "rem", fontStretch: l.stretch + "%" },
                                      children: l.lines.map((p, r) => a("span", { children: [p, " "] }, r)),
                                    }),
                                  ],
                                },
                                o,
                              );
                            }),
                          }),
                        ],
                      },
                      s.id,
                    ),
                  ),
              }),
            !e.progress.total &&
              a("p", {
                class: "here",
                children: [y.here, " ", a("b", { class: "num", children: e.progress.present })],
              }),
          ],
        }),
        a("div", {
          class: `idle${e.progress.total ? "" : " early"}`,
          children: [
            a("p", { children: e.progress.total ? y.noneAny(n) : y.noneYet }),
            a("ul", {
              children: t.map((s) =>
                a(
                  "li",
                  {
                    class: s.kind,
                    children: [
                      a("b", { class: "sheet", children: [a("span", { class: "sr", children: [y.table, " "] }), s.n] }),
                      a("span", { children: s.kind === "out" ? y.out : y.free }),
                    ],
                  },
                  s.n,
                ),
              ),
            }),
          ],
        }),
      ],
    });
  }
  function Kt({ s: e, p: t, h: n }) {
    let s = t.groups.map((p) => e.groups.find((r) => r.id === p)),
      o = s.length === 1,
      i = Math.ceil(s.length / 2),
      c = o ? 184 : 89.6,
      l = (n - (i - 1) * 2.4) / i;
    return a("ul", {
      class: `groups${o ? " one" : ""}`,
      style: { gridTemplateColumns: `repeat(${o ? 1 : 2},${c}rem)`, gridAutoRows: l + "rem" },
      children: s.map((p) => a(Un, { g: p, w: c, h: l, one: o, alone: e.groupsOf[t.div].length === 1 }, p.id)),
    });
  }
  function Un({ g: e, w: t, h: n, one: s, alone: o }) {
    let i = e.rows.reduce((g, x, v) => (x.through ? v : g), -1),
      c = i >= 0 ? 4.4 : 0,
      l = Math.min(s ? 13 : 9.4, (n - 5.2 - c) / e.rows.length),
      p = s ? 1.5 : 1,
      r = s ? [22, 22, 32] : [9, 9.6, 16],
      u = t - r.reduce((g, x) => g + x, 0) - (s ? 14 : 7.4) - 1.2,
      b = (g) => (g.outside || g.gone ? K(g.outside ? y.outside : y.gone, 650, 80) * 4 + 2.4 : 0),
      d = Math.min(
        ...e.rows.map(
          (g) => J(g.name, u - b(g), l, { one: !0, weight: 800, max: Math.min(l * 0.8, s ? 7.6 : 5.8) }).size,
        ),
      ),
      h = (g) =>
        g.outside ? y.outside : g.gone ? y.gone : s && !e.through && e.final && g.place < 4 ? y.place(g.place) : "";
    return a("li", {
      class: "group",
      style: {
        "--cols": `${s ? 12 : 6.4}rem 1fr ${r.map((g) => g + "rem").join(" ")}`,
        fontSize: (s ? 5.4 : 4.5) + "rem",
      },
      children: [
        a("div", {
          class: "row head",
          children: [
            o ? a("span", {}) : a("h2", { children: `${y.Group} ${e.name}` }),
            y.cols.map((g) => a("span", { children: g }, g)),
          ],
        }),
        a("ol", {
          children: e.rows.flatMap((g, x) => [
            a(
              "li",
              {
                class: `row${g.through ? " through" : ""}${g.outside ? " outside" : ""}${!e.through && e.final && !x ? " through" : ""}`,
                style: { height: l + "rem" },
                children: [
                  a("b", { class: "num at", children: g.place }),
                  a("span", {
                    class: "who",
                    style: { fontSize: d + "rem", fontStretch: V(g.name, u - b(g), d, 800) + "%" },
                    children: [g.name, h(g) && !(s && !g.outside && !g.gone) && a("small", { children: h(g) })],
                  }),
                  a("b", { class: "num", children: g.won }),
                  a("span", { class: "num", children: g.sets.join(":") }),
                  a("span", { class: "num", children: g.points.join(":") }),
                ],
              },
              g.id,
            ),
            x === i &&
              a(
                "li",
                {
                  class: "limit",
                  children: a("b", { children: y.net(e.final, e.rows.filter((v) => v.through).length) }),
                },
                "net",
              ),
          ]),
        }),
      ],
    });
  }
  var tt = ["round16", "quarterfinal", "semifinal", "final"];
  function Jt({ s: e, p: t, h: n, live: s }) {
    let o = e.matches.filter((f) => f.division === t.div && f.stage !== "group"),
      i = e.divisions.find((f) => f.id === t.div)?.places,
      c = tt.filter((f) => o.some((P) => P.stage === f)),
      l = c.length,
      p = l > 3 ? 5 : 9,
      r = (184 - p * (l - 1)) / l,
      u = o.find((f) => f.stage === "final"),
      b = o.find((f) => f.stage === "third"),
      d = o.filter((f) => f.stage === c[0]).length,
      h = (n - 5) / d,
      g = ((n - 5) / 2 - 6.5) / 1.5,
      x = Math.min(h - (d > 4 ? 0.8 : 2.4), 24, l === 2 && b ? g : 99, i && l < 4 ? 17 : 99),
      v = (f, P = c.indexOf(f.stage)) =>
        d === 2 && !P ? ((f.order ?? 1) === 1 ? 5 + x / 2 : n - x / 2) : 5 + h * 2 ** P * ((f.order ?? 1) - 0.5),
      M = (r + p) * (l - 1),
      S = Math.min(Math.max(x, d > 4 ? 16.2 : 0), g),
      q = (f) => (f === b ? Math.min(n - S / 2, v(u) + S + 7.5) : v(f)),
      j = (f) => (f.stage === c[0] ? x : S),
      $ = o.map((f) => ({ m: f, x: f === b ? M : (r + p) * c.indexOf(f.stage), y: q(f), h: j(f) })),
      E = (f, P) => $.find((z) => z.m.stage === f && (z.m.order ?? 1) === P),
      B = $.flatMap((f) => {
        let P = c.indexOf(f.m.stage),
          z = f.m.order ?? 1;
        if (P < 0 || P === l - 1) return [];
        let C = E(c[P + 1], Math.ceil(z / 2)),
          pe = [],
          X = f.m.winner ? (f.m.winner === f.m.a ? -1 : 1) : 0,
          ne = f.x + r,
          ae = f.y + (X * f.h) / 4,
          me = z % 2 ? -1 : 1,
          se = (Y) => (Math.abs(Y - ae) < 0.6 ? ae : Y);
        if (
          (C &&
            pe.push(
              a(
                "path",
                {
                  id: "w-" + f.m.id,
                  class: X ? "won" : "open",
                  d: `M${ne} ${ae}H${ne + p * 0.62}V${se(C.y + (me * C.h) / 4)}H${C.x}`,
                },
                f.m.id,
              ),
            ),
          P === l - 2 && b)
        ) {
          let Y = $.find((I) => I.m === b);
          pe.push(
            a(
              "path",
              {
                id: "l-" + f.m.id,
                class: "lost",
                d: `M${ne} ${f.y - ((X || -me) * f.h) / 4}H${ne + p * (z % 2 ? 0.82 : 0.3)}V${Y.y + (me * Y.h) / 4}H${Y.x}`,
              },
              f.m.id + "l",
            ),
          );
        }
        return pe;
      }),
      m = (f) => (f.stage === "third" ? "final" : f.stage),
      _ = {};
    for (let f of c) {
      let P = $.filter((C) => m(C.m) === f)
          .map((C) => Yt(C.m, C.h, r, e))
          .filter(Boolean),
        z = Math.max(0, ...P);
      _[f] = Math.min(99, 1.3 * Math.min(99, ...P), ...P.filter((C) => C > z * 0.66));
    }
    let w = R(null),
      k = R(new Set(o.filter((f) => f.winner).map((f) => f.id))),
      A = o
        .filter((f) => f.winner)
        .map((f) => f.id)
        .join();
    Z(() => {
      let f = o.filter((z) => z.winner && !k.current.has(z.id));
      if ((f.forEach((z) => k.current.add(z.id)), le())) return;
      let P = parseFloat(getComputedStyle(document.documentElement).fontSize);
      for (let z of f)
        for (let [C, pe] of [
          ["w-", 400],
          ["l-", 1800],
        ]) {
          let X = w.current.querySelector("#" + C + z.id);
          if (!X) continue;
          let ne = X.getTotalLength(),
            ae = C === "w-" ? z.winner : z.a === z.winner ? z.b : z.a,
            me = C === "l-" ? "third" : c[c.indexOf(z.stage) + 1],
            se = w.current.querySelector(`[data-stage=${me}] [data-who="${ae}"]`),
            Y = w.current.querySelector(`[data-stage=${z.stage}][data-id=${z.id}] [data-who="${ae}"]`);
          if (!se || !Y) continue;
          C === "w-" &&
            X.animate([{ strokeDasharray: `0 ${ne}` }, { strokeDasharray: `${ne} 0` }], {
              duration: 1200,
              delay: pe,
              easing: te,
              fill: "backwards",
            });
          let I = document.createElement("b"),
            st = w.current.getBoundingClientRect(),
            it = (G) => {
              let F = G.querySelector("span").getBoundingClientRect();
              return [(F.left - st.left) / P, (F.top + F.height / 2 - st.top) / P];
            };
          ((I.className = C === "w-" ? "token win" : "token"),
            (I.textContent = e.players[ae]),
            (I.style.fontSize = se.style.fontSize),
            (I.style.fontStretch = se.style.fontStretch),
            w.current.append(I));
          let en = I.offsetWidth / P,
            at = X.getPointAtLength(0),
            tn = X.getPointAtLength(ne),
            ot = at.x + (tn.x - at.x) * (C === "w-" ? 0.62 : (z.order ?? 1) % 2 ? 0.82 : 0.3) - en + 1,
            [nn, rt] = it(Y),
            [sn, lt] = it(se),
            an = (G, F) => ({ visibility: "visible", transform: `translate(${G}rem,${F}rem) translateY(-50%)` }),
            _e = [
              [nn - 0.8, rt],
              [ot, rt],
              [ot, lt],
              [sn - 0.8, lt],
            ],
            pt = _e.map((G, F) => (F ? Math.hypot(G[0] - _e[F - 1][0], G[1] - _e[F - 1][1]) : 0)),
            on = pt.reduce((G, F) => G + F, 0),
            rn = 0;
          se.dataset.hold = y.from[z.stage]?.[C === "w-" ? 0 : 1] ?? "";
          let ut = () => {
            (delete se.dataset.hold, I.remove());
          };
          I.animate(
            _e.map((G, F) => ({ ...an(G[0], G[1]), offset: (rn += pt[F]) / on })),
            { duration: 1300, delay: pe, easing: te, fill: "forwards" },
          ).finished.then(ut, ut);
        }
    }, [A]);
    let T = v(u) - S / 2 - 5.4;
    return a("div", {
      class: "bracket",
      ref: w,
      style: { height: n + "rem" },
      children: [
        a("svg", { viewBox: `0 0 184 ${n}`, "aria-hidden": "true", children: B }),
        c.map((f, P) => {
          let z = E(f, 1);
          return a(
            "h2",
            {
              style: { left: (r + p) * P + "rem", top: (l > 3 ? 0 : z.y - z.h / 2 - 5) + "rem" },
              children: y.stage[f],
            },
            f,
          );
        }),
        b && a("h2", { style: { left: M + "rem", top: q(b) - S / 2 - 5 + "rem" }, children: y.stage.third }),
        $.map((f) =>
          a(Wn, { ...f, w: r, s: e, live: s, size: _[f.m.stage === "third" ? "final" : f.m.stage] }, f.m.id),
        ),
        i &&
          a("ol", {
            class: "places",
            style: { left: M + "rem", width: r + "rem", top: 0, height: T - 1 + "rem" },
            children: i.map((f, P) => {
              let z = Math.min(T / 3.3, 8),
                C = J(e.players[f], r - 8, z, { one: !0, max: z * 0.74, weight: 800 });
              return a(
                "li",
                {
                  class: P ? "" : "first",
                  children: [
                    a("b", { class: "num", children: [P + 1, "."] }),
                    a("span", {
                      style: { fontSize: C.size + "rem", fontStretch: C.stretch + "%" },
                      children: e.players[f],
                    }),
                  ],
                },
                f,
              );
            }),
          }),
      ],
    });
  }
  function Xt(e, t, n, s, o = 6.4) {
    let i = e.status === "playing",
      c = e.status === "called",
      l = !!e.winner,
      p = t < 10 ? 0.3 : 0.6,
      r = t / 2 - p,
      u = n > 50,
      b = u && (i || c) && e.table ? 9 : 0,
      d = u ? e.sets : [],
      h = Math.min(r * 0.62, 5),
      g = h * 1.42,
      x = i ? Math.min(r * 0.98, u ? 9 : 5) * 1.24 + (u ? 4.8 : 4) : 0,
      v = n - b - d.length * g - (l || i ? 5.6 : 0) - x - (t < 10 ? 3.8 : 4.2),
      M = tt[tt.indexOf(e.stage === "third" ? "final" : e.stage) - 1],
      S = ($) => (e[$] ? s.players[e[$]] : (y.from[M]?.[e.stage === "third" ? 1 : 0] ?? "")),
      q = ($) => ((e.timeoutUsed?.includes($) ? 1 : 0) + (e.cards?.filter((E) => E.player === $).length ?? 0)) * 4,
      j = ["a", "b"].map(($) =>
        J(S($), v - (u ? q($) : 0), r, {
          one: r < 7 || r > 8.5,
          lh: t < 10 ? 0.98 : 1.08,
          max: e[$] ? o : Math.min(4, Math.max(3.4, r * 0.6)),
          weight: e[$] ? 700 : 600,
        }),
      );
    return { play: i, called: c, done: l, half: r, plate: b, roomy: u, sc: d, ds: h, cw: g, fits: j, nw: v };
  }
  var Yt = (e, t, n, s) => {
    let o = Xt(e, t, n, s).fits,
      i = ["a", "b"].flatMap((c, l) => (e[c] ? [o[l].size] : []));
    return i.length ? Math.min(...i) : 0;
  };
  function Wn({ m: e, x: t, y: n, h: s, w: o, s: i, live: c, size: l }) {
    let {
        play: p,
        called: r,
        done: u,
        half: b,
        plate: d,
        roomy: h,
        sc: g,
        ds: x,
        cw: v,
        fits: M,
      } = Xt(e, s, o, i, Math.min(l, Yt(e, s, o, i) || 6.4)),
      S = he(e),
      q = c ? qe(e) : null,
      j = R(null),
      $ = R(d);
    return (
      Z(() => {
        let E = $.current - d;
        (($.current = d),
          E > 0 &&
            u &&
            !le() &&
            requestAnimationFrame(() =>
              j.current
                ?.querySelectorAll(".nm")
                .forEach((B) =>
                  B.animate([{ transform: `translateX(${E}rem)` }, { transform: "none" }], {
                    duration: 380,
                    easing: te,
                  }),
                ),
            ));
      }, [d]),
      a("div", {
        ref: j,
        "data-stage": e.stage,
        "data-id": e.id,
        class: `match ${s < 10 ? "low " : ""}${u ? "done" : p ? "play" : r ? "called" : "wait"}`,
        style: { left: t + "rem", top: n - s / 2 + "rem", width: o + "rem", height: s + "rem" },
        children: [
          d > 0 &&
            a("b", {
              class: "sheet",
              style: { fontSize: Math.min(s * 0.7, p ? Math.min(7, (s - 9) * 0.95) : 7) + "rem" },
              children: [
                a("span", { class: s > 13 ? "lbl" : "sr", children: [y.table, " "] }),
                e.table,
                p && s > 13 && a("small", { class: "now", children: y.live }),
              ],
            }),
          a("div", {
            class: "surf",
            children: [
              ["a", "b"].map((E, B) => {
                let m = M[B],
                  _ = u && e.winner !== e[E];
                return a(
                  "div",
                  {
                    class: `half${_ ? " lost" : ""}${e[E] ? "" : " tba"}`,
                    children: [
                      a("p", {
                        class: "nm",
                        "data-who": e[E] ?? void 0,
                        style: { fontSize: m.size + "rem", fontStretch: m.stretch + "%" },
                        children: [
                          m.lines.map((w, k) => a("span", { children: [w, " "] }, k)),
                          h && p && a("i", { class: "marks", children: a(et, { m: e, s: E }) }),
                        ],
                      }),
                      q === E && a("i", { class: "ball", role: "img", "aria-label": y.serves }),
                      g.map((w, k) =>
                        a(
                          "span",
                          {
                            class: "num sc" + (w[B] > w[1 - B] ? " up" : ""),
                            style: { width: v + "rem", fontSize: x + "rem" },
                            children: w[B],
                          },
                          k,
                        ),
                      ),
                      (u || p) &&
                        a("b", {
                          class: "num st",
                          style: { fontSize: Math.min(Math.max(b * 0.8, 3.4), 6) + "rem" },
                          children: S[B],
                        }),
                      p && a(ge, { v: e.now[B], cls: "pts", size: Math.min(b * 0.98, h ? 9 : 5) }),
                    ],
                  },
                  E,
                );
              }),
              a("i", { class: "net" }),
            ],
          }),
        ],
      })
    );
  }
  var nt = 3;
  function Fn({ s: e, lost: t, retry: n, legend: s }) {
    let o = e.divisions.filter((u) => u.stage === "groups"),
      i = e.progress,
      c = Array.from({ length: i.total }, (u, b) => b < i.played),
      [l, p] = y.played(i.played, i.total),
      r = i.more ? y.more(o.length === 1 ? y.div(o[0].name) : void 0) : "";
    return a("header", {
      class: `bar${t ? " lost" : ""}`,
      children: [
        a("div", {
          class: "say",
          children: [
            a("p", {
              class: "title",
              children: t
                ? a(U, {
                    children: [
                      a("b", { role: "status", children: [y.lost, " ", y.retry(n)] }),
                      a("span", { children: [e.name, ", ", e.venue] }),
                    ],
                  })
                : a(U, { children: [a("b", { children: e.name }), a("span", { children: e.venue })] }),
            }),
            s &&
              !t &&
              a("p", {
                class: "legend",
                children: [
                  a("span", { children: [a("i", { class: "ball" }), y.serves] }),
                  a("span", { children: [a("i", { class: "T", children: "T" }), y.used] }),
                ],
              }),
            a("div", {
              class: i.without ? "scope" : "all",
              children: [
                a("p", {
                  class: "how",
                  children: [
                    a("span", {
                      class: "far",
                      children: [
                        i.total ? a(U, { children: [l, " ", a("b", { children: p })] }) : null,
                        r && !i.without && a("small", { children: r }),
                      ],
                    }),
                    i.total > 0 &&
                      a(U, {
                        children: [
                          a("span", { children: [y.present, " ", a("b", { children: i.present })] }),
                          a("span", { children: [y.playing, " ", a("b", { children: i.playing })] }),
                        ],
                      }),
                    a("b", {
                      class: "clock",
                      children: t ? y.asOf(e.clock + ":" + String(Math.floor(e.at % 60)).padStart(2, "0")) : e.clock,
                    }),
                  ],
                }),
                i.without &&
                  a("p", {
                    class: "only",
                    children: [a("b", { children: y.without(i.without) }), r && a("span", { children: r })],
                  }),
              ],
            }),
          ],
        }),
        a("p", {
          class: "cells",
          "aria-hidden": "true",
          children: [c.map((u, b) => a("i", { class: u ? "on" : "" }, b)), i.more && a("em", {})],
        }),
      ],
    });
  }
  function Gn({ s: e, hide: t }) {
    let n = e.tables.filter((r) => r.kind === "called" && !t.includes(r.n));
    if (!n.length) return null;
    let s = (184 - (n.length - 1) * 2) / n.length,
      o = n.length === 1,
      i = o ? 36 : n.length === 2 ? 27 : 20,
      c = s - i - 5.6,
      l = Math.min(7.4, ...n.map((r) => c / K(`${r.a}, ${r.b}`, 800, 66))),
      p = Math.min(...n.flatMap((r) => [r.a, r.b]).map((r) => J(r, c, 5, { one: !0, max: 5, weight: 800 }).size));
    return a("ul", {
      class: "calls",
      children: n.map((r) => {
        let u = `${r.a}, ${r.b}`;
        return a(
          "li",
          {
            style: { width: s + "rem" },
            children: [
              a("b", {
                class: "sheet",
                style: { width: i + "rem", fontSize: (o ? 7.6 : n.length === 2 ? 5.8 : 4.4) + "rem" },
                children: [y.to, " ", r.n],
              }),
              l >= 5
                ? a("b", {
                    class: "names",
                    style: { fontSize: l + "rem", fontStretch: V(u, c, l, 800) + "%" },
                    children: u,
                  })
                : a("b", {
                    class: "names two",
                    style: { fontSize: p + "rem" },
                    children: [
                      a("span", { style: { fontStretch: V(r.a, c, p, 800) + "%" }, children: r.a }),
                      a("span", { class: "sr", children: ", " }),
                      a("span", { style: { fontStretch: V(r.b, c, p, 800) + "%" }, children: r.b }),
                    ],
                  }),
            ],
          },
          r.n,
        );
      }),
    });
  }
  function Qt({ h: e, sub: t, p: n, back: s, end: o }) {
    return a("header", {
      class: "top",
      children: [
        a("h1", { children: [e, t && a("span", { children: [", ", t] })] }),
        a("p", {
          children: [
            n.pages > 1 && a("b", { class: "num", children: y.page(n.page, n.pages) }),
            s !== void 0 && a("span", { class: "num", children: y.back(Math.ceil(s), !!o) }),
          ],
        }),
      ],
    });
  }
  function Vn({ s: e, p: t, live: n, back: s }) {
    let o = e.tables.filter((u) => u.kind === "called" && !(t.tables ?? []).includes(u.n)).length ? 12.6 : 0,
      i = e.divisions.find((u) => u.id === t.div),
      c = t.kind === "tables" && t.pages > 1;
    if (t.kind === "tables")
      return a("div", {
        class: c ? "shift" : "",
        children: a(Zt, {
          s: e,
          nums: t.tables,
          live: n,
          room: 108 - 11.6 - 1.8 - o - (c ? 7 : 0),
          head: c ? a(Qt, { h: y.tables(t.tables[0], t.tables[t.tables.length - 1], e.tables.length), p: t }) : void 0,
        }),
      });
    let l =
        108 -
        20.6 -
        2 -
        o +
        (t.kind === "bracket" && e.matches.some((u) => u.division === t.div && u.stage === "round16") ? 2.2 : 0),
      p = y.div(i.name),
      r = e.groups.filter((u) => t.groups?.includes(u.id));
    return a("section", {
      class: `part other${e.matches.some((u) => u.division === t.div && u.stage === "round16") && t.kind === "bracket" ? " tight" : ""}`,
      children: [
        a(Qt, {
          h: p,
          sub: t.kind === "bracket" ? y.playoff : r.length === 1 && !r[0].through ? y.order(r[0].final) : y.groups,
          p: t,
          back: s,
          end: e.progress.total > 0 && e.progress.played >= e.progress.total && !e.progress.more,
        }),
        a("div", {
          class: "body",
          children: t.kind === "groups" ? a(Kt, { s: e, p: t, h: l }) : a(Jt, { s: e, p: t, h: l, live: n }),
        }),
      ],
    });
  }
  function In({ failed: e, retry: t }) {
    return a("section", {
      class: `waiting${e ? " failed" : ""}`,
      children: [
        a(
          "div",
          { class: "torn", children: [a("i", {}), a("i", {}), a("u", { class: "ball" })] },
          e ? (t === nt ? "a" : "b") : "c",
        ),
        a("h1", { children: e ? y.failed : y.loading }),
        e && a("p", { class: "num", role: "status", children: y.again(t) }),
      ],
    });
  }
  function Zn() {
    let [e, t] = Ce(Ot),
      [n, s] = Ce(() => performance.now()),
      o = R(null),
      [i, c] = Ce(0);
    (Ve(() => {
      let f = () => {
          (Wt(), c((z) => z + 1));
        },
        P = setTimeout(f, 4e3);
      document.fonts
        .load("700 20px Archivo", "aľ")
        .then(() => document.fonts.ready)
        .then(() => {
          (clearTimeout(P), f());
        }, f);
    }, []),
      Ve(() => {
        let f = setInterval(() => s(performance.now()), 200);
        return () => clearInterval(f);
      }, []));
    let l = Math.min(de, e.t0 + Math.max(0, n - e.since) / 1e3),
      p = l >= de,
      r = e.scene === "live" || e.scene === "ten",
      u = e.lost || (r && l >= 100 && l < 112),
      b = e.lost ? e.lostAt : 100,
      d = Ee(() => je(e.scene, u ? Math.min(l, b) : Math.floor(l * 2) / 2), [e.scene, u, b, Math.floor(l * 2)]);
    o.current = d;
    let h = e.hold !== null ? e.hold : Math.max(0, l + e.shift),
      g = Ee(() => [0, 1, 2, 3].flatMap((f) => Be(d, f)), [d]),
      x = 0,
      v = h;
    for (; v >= g[x].secs && x < g.length - 1;) v -= g[x++].secs;
    let M = g[x],
      S = g[x].secs - v;
    for (let f = x + 1; f < g.length && g[f].kind !== "tables"; f++) S += g[f].secs;
    let q = Math.max(
        1,
        nt - Math.floor((e.lost ? (n - e.lostSince) / 1e3 : e.fail ? (n - e.failSince) / 1e3 : l - 100) % nt),
      ),
      j = `${e.scene}|${M.kind}|${M.div}|${M.page}`,
      $ = e.fail ? "fail" : e.loading || !i ? "load" : j,
      E = R(null),
      B = R(null),
      m = R(null),
      _ = R($),
      w = R(null),
      k = R(),
      A = R(null);
    Z(() => {
      let f = m.current;
      if (((m.current = E.current), _.current === $)) return;
      let P = ["load", "fail"].includes(_.current);
      if (((_.current = $), !(le() || P))) {
        if (f && B.current) {
          k.current?.cancel();
          let z = f.querySelector(".calls");
          if ((A.current.replaceChildren(), z && E.current.querySelector(".calls"))) {
            let C = z.cloneNode(!0);
            (A.current.append(C), setTimeout(() => C.remove(), 940));
          }
          (B.current.replaceChildren(f), setTimeout(() => f.remove(), 950));
        }
        ((k.current = E.current?.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], {
          duration: 950,
          easing: te,
        })),
          w.current?.animate(
            [
              { left: "-.9rem", visibility: "visible" },
              { left: "191.1rem", visibility: "visible" },
            ],
            { duration: 950, easing: te },
          ));
      }
    }, [$]);
    let T = () => {
      let f = e.hold !== null ? e.hold - v + M.secs : h - v + M.secs;
      t({ ...e, shift: f - l, hold: e.hold !== null ? f : null });
    };
    return a(U, {
      children: [
        e.strip && a(Ut, { d: e, set: t, t: l, now: n, rot: h, next: T, end: p }),
        a("main", {
          class: `hall${u && $ !== "fail" && $ !== "load" ? " stale" : ""}`,
          "data-part": $,
          children:
            $ === "fail" || $ === "load"
              ? a(In, { failed: e.fail, retry: q })
              : a(U, {
                  children: [
                    a(Fn, {
                      s: d,
                      lost: u,
                      retry: q,
                      legend: M.kind === "tables" && d.tables.some((f) => f.kind === "play" && M.tables.includes(f.n)),
                    }),
                    a(
                      "div",
                      {
                        class: "stage",
                        ref: E,
                        children: [
                          a(Vn, { s: d, p: M, live: !u, back: e.hold === null && !p ? S : void 0 }),
                          a(Gn, { s: d, hide: M.kind === "tables" ? M.tables : [] }),
                        ],
                      },
                      j,
                    ),
                    a("div", { class: "ghost", ref: B, "aria-hidden": "true" }),
                    a("div", { class: "held", ref: A, "aria-hidden": "true" }),
                    a("i", { class: "sweep", ref: w }),
                  ],
                }),
        }),
      ],
    });
  }
  Tt(a(Zn, {}), document.getElementById("app"));
})();
