"""仅用于已完成测试的隔离浏览器上下文。"""
import traceback


def close_isolated_context(context, errors):
    """保留拦截直至业务标签退出，等静态回调结束后关闭，记录每一阶段的错误。"""
    try:
        tabs = list(context.pages)
        for tab in tabs:
            # 上下文等待时会移除自身的路由，先由每个标签拒绝后续请求。
            tab.route("**/*", lambda route: route.abort("blockedbyclient"))
            tab.goto("about:blank", wait_until="load")
        if any(tab not in tabs or tab.url != "about:blank" for tab in context.pages):
            raise RuntimeError("仍有业务页，保留上下文拦截并直接关闭")
        context.unroute_all(behavior="wait")
    except Exception:
        errors.append(traceback.format_exc())
    finally:
        try:
            context.close()
        except Exception:
            errors.append(traceback.format_exc())
